//! Filesystem boundary for notes.
//!
//! Every path that comes from a client passes through [`note_path`], which
//! rejects absolute paths, dot segments, control characters, non-Markdown
//! extensions and symlinks. Writes are atomic (temp file + rename).

use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};

use crate::error::{Error, Result};

pub const MAX_NOTE_BYTES: u64 = 1_048_576;
pub const MAX_PDF_BYTES: u64 = 25 * 1024 * 1024;
const MAX_MARKS_BYTES: u64 = 2 * 1024 * 1024;
const MAX_ID_LEN: usize = 400;
const MAX_SEGMENT_LEN: usize = 120;

/// Validates a vault-relative note id (no `.md`) and returns the file path.
pub fn note_path(root: &Path, id: &str) -> Result<PathBuf> {
    let relative = validate_id(id)?;
    resolve_checked(root, &relative)
}

/// Validates a vault-relative PDF id (`.pdf` required) and returns the path.
pub fn pdf_path(root: &Path, id: &str) -> Result<PathBuf> {
    let relative = validate_pdf_id(id)?;
    resolve_checked(root, &relative)
}

/// Walks the relative path component by component, refusing symlinks in any
/// segment and paths that cross a regular file before the last segment.
fn resolve_checked(root: &Path, relative: &Path) -> Result<PathBuf> {
    let mut current = root.to_path_buf();
    let total = relative.components().count();
    let mut missing = false;
    for (index, component) in relative.components().enumerate() {
        let Component::Normal(name) = component else {
            return Err(Error::InvalidPath("unexpected path component".into()));
        };
        current.push(name);
        // Keep building the full path even after the first missing component,
        // otherwise `a/b/c` would resolve to `a` on a cold vault.
        if missing {
            continue;
        }
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                let is_last = index + 1 == total;
                if meta.file_type().is_symlink() {
                    return Err(Error::InvalidPath("symlinks are not followed".into()));
                }
                if !is_last && !meta.is_dir() {
                    return Err(Error::InvalidPath("path crosses a file".into()));
                }
            }
            Err(err) if err.kind() == ErrorKind::NotFound => missing = true,
            Err(err) => return Err(Error::Io(err)),
        }
    }
    Ok(current)
}

fn validate_segments(id: &str) -> Result<Vec<String>> {
    let id = id.trim();
    if id.is_empty() {
        return Err(Error::InvalidPath("empty id".into()));
    }
    if id.len() > MAX_ID_LEN || id.contains('\0') || id.contains('\\') {
        return Err(Error::InvalidPath("illegal characters".into()));
    }
    if id.starts_with('/') || id.starts_with('~') || id.contains(':') {
        return Err(Error::InvalidPath("path must be vault-relative".into()));
    }
    if id.split('/').any(|segment| segment.len() > MAX_SEGMENT_LEN) {
        return Err(Error::InvalidPath("path segment too long".into()));
    }
    let mut segments: Vec<String> = Vec::new();
    for segment in id.split('/') {
        // Hidden segments are refused too: otherwise a save could write into
        // `.obsidian/` (or `.git/`) where the vault index would never see it.
        if segment.is_empty() || segment.starts_with('.') {
            return Err(Error::InvalidPath("dot segments are not allowed".into()));
        }
        if segment.chars().any(|c| c.is_control()) {
            return Err(Error::InvalidPath("control characters".into()));
        }
        segments.push(segment.to_string());
    }
    Ok(segments)
}

fn join_segments(segments: &[String]) -> PathBuf {
    let mut relative = PathBuf::new();
    for segment in segments {
        relative.push(segment);
    }
    relative
}

/// Returns a safe relative `PathBuf` ending in `.md`.
fn validate_id(id: &str) -> Result<PathBuf> {
    let mut segments = validate_segments(id)?;
    // Append `.md` instead of replacing an unknown extension so a title like
    // "notes.txt" maps to `notes.txt.md` and never overwrites another file type.
    if let Some(last) = segments.last_mut() {
        if !last.to_ascii_lowercase().ends_with(".md") {
            last.push_str(".md");
        }
    }
    Ok(join_segments(&segments))
}

/// PDFs keep their extension in the vault id, unlike Markdown notes.
fn validate_pdf_id(id: &str) -> Result<PathBuf> {
    let segments = validate_segments(id)?;
    let last = segments
        .last()
        .ok_or_else(|| Error::InvalidPath("empty id".into()))?;
    if !last.to_ascii_lowercase().ends_with(".pdf") {
        return Err(Error::InvalidPath("expected a .pdf file".into()));
    }
    Ok(join_segments(&segments))
}

/// Removes the `.md` suffix so ids match the ones in the graph payload.
pub fn strip_md(id: &str) -> &str {
    let lower_ok = id.len() > 3 && id[id.len() - 3..].eq_ignore_ascii_case(".md");
    if lower_ok {
        &id[..id.len() - 3]
    } else {
        id
    }
}

pub fn read_note(root: &Path, id: &str) -> Result<String> {
    let path = note_path(root, id)?;
    let meta = fs::metadata(&path).map_err(|err| {
        if err.kind() == ErrorKind::NotFound {
            Error::NotFound
        } else {
            Error::Io(err)
        }
    })?;
    if !meta.is_file() {
        return Err(Error::NotFound);
    }
    if meta.len() > MAX_NOTE_BYTES {
        return Err(Error::TooLarge {
            limit: MAX_NOTE_BYTES,
        });
    }
    fs::read_to_string(path).map_err(Error::Io)
}

/// Writes a note atomically, creating missing folders inside the vault.
pub fn write_note(root: &Path, id: &str, content: &str) -> Result<PathBuf> {
    if content.len() as u64 > MAX_NOTE_BYTES {
        return Err(Error::TooLarge {
            limit: MAX_NOTE_BYTES,
        });
    }
    let path = note_path(root, id)?;
    ensure_parents(root, &path)?;

    // Re-validate after folder creation: closes the window where a symlinked
    // directory could have been introduced between the two calls.
    let verified = note_path(root, strip_md(id))?;
    if verified != path {
        return Err(Error::InvalidPath("path changed during write".into()));
    }
    atomic_write(&path, content.as_bytes(), "note")?;
    Ok(path)
}

fn atomic_write(path: &Path, bytes: &[u8], fallback_stem: &str) -> Result<()> {
    let unique = format!(
        ".{}.{}.tmp",
        path.file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(fallback_stem),
        crate::dates::now_millis()
    );
    let temp = path.with_file_name(unique);

    let write_result = (|| -> Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        crate::replace_file(&temp, path)?;
        Ok(())
    })();

    if write_result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    write_result?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

pub fn read_pdf(root: &Path, id: &str) -> Result<Vec<u8>> {
    let path = pdf_path(root, id)?;
    let meta = fs::metadata(&path).map_err(|err| {
        if err.kind() == ErrorKind::NotFound {
            Error::NotFound
        } else {
            Error::Io(err)
        }
    })?;
    if !meta.is_file() {
        return Err(Error::NotFound);
    }
    if meta.len() > MAX_PDF_BYTES {
        return Err(Error::TooLarge {
            limit: MAX_PDF_BYTES,
        });
    }
    fs::read(path).map_err(Error::Io)
}

/// Writes a PDF atomically, creating missing folders inside the vault.
pub fn write_pdf(root: &Path, id: &str, bytes: &[u8]) -> Result<PathBuf> {
    if bytes.len() as u64 > MAX_PDF_BYTES {
        return Err(Error::TooLarge {
            limit: MAX_PDF_BYTES,
        });
    }
    let path = pdf_path(root, id)?;
    ensure_parents(root, &path)?;
    let verified = pdf_path(root, id)?;
    if verified != path {
        return Err(Error::InvalidPath("path changed during write".into()));
    }
    atomic_write(&path, bytes, "document")?;
    Ok(path)
}

/// Best-effort delete of a Markdown or PDF file. Folders stay in place.
pub fn delete_note(root: &Path, id: &str) -> Result<()> {
    let trimmed = id.trim();
    let is_pdf = trimmed.to_ascii_lowercase().ends_with(".pdf");
    let path = if is_pdf {
        pdf_path(root, trimmed)?
    } else {
        note_path(root, trimmed)?
    };
    let meta = fs::metadata(&path).map_err(|err| {
        if err.kind() == ErrorKind::NotFound {
            Error::NotFound
        } else {
            Error::Io(err)
        }
    })?;
    if !meta.is_file() {
        return Err(Error::NotFound);
    }
    fs::remove_file(&path).map_err(|err| {
        if err.kind() == ErrorKind::NotFound {
            Error::NotFound
        } else {
            Error::Io(err)
        }
    })
}

fn cortex_dir(root: &Path) -> PathBuf {
    root.join(".cortex")
}

fn checked_cortex_dir(root: &Path) -> Result<PathBuf> {
    let dir = cortex_dir(root);
    match fs::symlink_metadata(&dir) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(Error::InvalidPath("unsafe marks folder".into()));
            }
        }
        Err(err) if err.kind() == ErrorKind::NotFound => {}
        Err(err) => return Err(Error::Io(err)),
    }
    Ok(dir)
}

/// Reads the hidden PDF marks store. Missing store -> `None`.
pub fn read_pdf_marks(root: &Path) -> Result<Option<String>> {
    let dir = checked_cortex_dir(root)?;
    let path = dir.join("pdf-marks.json");
    let meta = match fs::symlink_metadata(&path) {
        Ok(meta) => meta,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(Error::Io(err)),
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(Error::InvalidPath("unsafe marks file".into()));
    }
    if meta.len() > MAX_MARKS_BYTES {
        return Err(Error::TooLarge {
            limit: MAX_MARKS_BYTES,
        });
    }
    fs::read_to_string(path).map(Some).map_err(Error::Io)
}

/// Writes the hidden PDF marks store atomically.
pub fn write_pdf_marks(root: &Path, content: &str) -> Result<()> {
    if content.len() as u64 > MAX_MARKS_BYTES {
        return Err(Error::TooLarge {
            limit: MAX_MARKS_BYTES,
        });
    }
    let dir = checked_cortex_dir(root)?;
    if !dir.exists() {
        fs::create_dir(&dir)?;
    }
    let dir = checked_cortex_dir(root)?;
    let path = dir.join("pdf-marks.json");
    if let Ok(meta) = fs::symlink_metadata(&path) {
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err(Error::InvalidPath("unsafe marks file".into()));
        }
    }
    atomic_write(&path, content.as_bytes(), "pdf-marks")
}

/// Removes one PDF's marks after the file is deleted. Missing or malformed
/// store data is ignored so a vault can still be cleaned up by hand.
pub fn remove_pdf_marks(root: &Path, id: &str) -> Result<()> {
    let Some(existing) = read_pdf_marks(root)? else {
        return Ok(());
    };
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&existing) else {
        return Ok(());
    };
    let Some(files) = value.get_mut("files").and_then(|v| v.as_object_mut()) else {
        return Ok(());
    };
    if files.remove(id).is_some() {
        write_pdf_marks(root, &value.to_string())?;
    }
    Ok(())
}

fn ensure_parents(root: &Path, path: &Path) -> Result<()> {
    let Some(parent) = path.parent() else {
        return Err(Error::InvalidPath("note needs a parent folder".into()));
    };
    if parent == root {
        return Ok(());
    }
    let relative = parent
        .strip_prefix(root)
        .map_err(|_| Error::InvalidPath("outside vault".into()))?;

    let mut current = root.to_path_buf();
    for component in relative.components() {
        let Component::Normal(name) = component else {
            return Err(Error::InvalidPath("unexpected path component".into()));
        };
        current.push(name);
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if meta.file_type().is_symlink() || !meta.is_dir() {
                    return Err(Error::InvalidPath("unsafe folder in path".into()));
                }
            }
            Err(err) if err.kind() == ErrorKind::NotFound => {
                fs::create_dir(&current)?;
            }
            Err(err) => return Err(Error::Io(err)),
        }
    }
    Ok(())
}

/// URL/file friendly slug: lowercase ASCII, dashes for separators.
pub fn slugify(title: &str) -> String {
    let mut out = String::with_capacity(title.len());
    let mut dash = false;
    for c in title.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
            dash = false;
        } else if (c.is_whitespace() || matches!(c, '-' | '_' | '/' | '\\'))
            && !dash
            && !out.is_empty()
        {
            out.push('-');
            dash = true;
        }
        if out.len() >= 80 {
            break;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "note".to_string()
    } else {
        trimmed
    }
}

/// Picks `title`, `title-2`, ... until the id is free.
pub fn unique_id(root: &Path, base: &str) -> String {
    for attempt in 1..128 {
        let candidate = if attempt == 1 {
            base.to_string()
        } else {
            format!("{base}-{attempt}")
        };
        if note_path(root, &candidate)
            .map(|p| !p.exists())
            .unwrap_or(false)
        {
            return candidate;
        }
    }
    format!("{base}-{}", crate::dates::now_millis())
}

/// Picks `Title.pdf`, `Title-2.pdf`, ... until the path is free.
pub fn unique_pdf_id(root: &Path, base_without_ext: &str) -> String {
    let base = base_without_ext
        .trim()
        .trim_end_matches(".pdf")
        .trim_end_matches(".PDF");
    for attempt in 1..128 {
        let candidate = if attempt == 1 {
            format!("{base}.pdf")
        } else {
            format!("{base}-{attempt}.pdf")
        };
        if pdf_path(root, &candidate)
            .map(|p| !p.exists())
            .unwrap_or(false)
        {
            return candidate;
        }
    }
    format!("{base}-{}.pdf", crate::dates::now_millis())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("tempdir");
        fs::create_dir_all(dir.path().join("Ideas")).unwrap();
        fs::write(dir.path().join("Ideas/Deep Work.md"), "# Deep Work\n").unwrap();
        dir
    }

    #[test]
    fn accepts_nested_ids() {
        let dir = vault();
        let path = note_path(dir.path(), "Ideas/Deep Work").unwrap();
        assert!(path.ends_with("Ideas/Deep Work.md"));
        assert_eq!(
            read_note(dir.path(), "Ideas/Deep Work").unwrap(),
            "# Deep Work\n"
        );
    }

    #[test]
    fn rejects_traversal_and_absolute_paths() {
        let dir = vault();
        for id in [
            "../escape",
            "Ideas/../../escape",
            "/etc/passwd",
            "Ideas/./x",
            "Ideas//x",
            "C:/windows",
            "~/.ssh/id_rsa",
            "Ideas\\x",
        ] {
            assert!(note_path(dir.path(), id).is_err(), "should reject {id}");
        }
    }

    #[test]
    fn rejects_non_markdown_extensions() {
        let dir = vault();
        let path = note_path(dir.path(), "Ideas/../../x.sh").unwrap_err();
        assert!(matches!(path, Error::InvalidPath(_)));
        // A harmless non-md name is rewritten to .md instead of written raw.
        let rewritten = note_path(dir.path(), "Ideas/ok.txt").unwrap();
        assert!(rewritten.ends_with("Ideas/ok.txt.md"));
    }

    #[test]
    fn rejects_oversized_content() {
        let dir = vault();
        let big = "x".repeat(MAX_NOTE_BYTES as usize + 1);
        assert!(matches!(
            write_note(dir.path(), "big", &big),
            Err(Error::TooLarge { .. })
        ));
    }

    #[test]
    fn creates_nested_folders_on_cold_vaults() {
        let dir = vault();
        write_note(dir.path(), "Projects/2026/Alpha", "# Alpha\n").unwrap();
        assert_eq!(
            fs::read_to_string(dir.path().join("Projects/2026/Alpha.md")).unwrap(),
            "# Alpha\n"
        );
        // Regression: a cold path used to resolve to its first missing segment.
        assert!(!dir.path().join("Projects").is_file());
        assert!(dir.path().join("Projects").is_dir());
    }

    #[test]
    fn writes_atomically_and_cleans_up() {
        let dir = vault();
        write_note(dir.path(), "Ideas/New", "# New\n").unwrap();
        assert_eq!(
            fs::read_to_string(dir.path().join("Ideas/New.md")).unwrap(),
            "# New\n"
        );
        let leftovers: Vec<_> = fs::read_dir(dir.path().join("Ideas"))
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn refuses_hidden_targets() {
        let dir = vault();
        for id in [".obsidian/app", ".git/hooks/pre-commit", "notes/.env"] {
            assert!(
                write_note(dir.path(), id, "x").is_err(),
                "{id} should be rejected"
            );
        }
    }

    // Windows needs developer mode or an elevated token to create symlinks, so
    // the escape check is exercised on Unix only; `note_path` itself is shared.
    #[cfg(unix)]
    #[test]
    fn refuses_symlink_escape() {
        let dir = vault();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("link")).unwrap();
        assert!(note_path(dir.path(), "link/secret").is_err());
    }

    #[test]
    fn overwrites_an_existing_note() {
        let dir = vault();
        write_note(dir.path(), "Ideas/Deep Work", "one").unwrap();
        write_note(dir.path(), "Ideas/Deep Work", "two").unwrap();
        let body = fs::read_to_string(dir.path().join("Ideas/Deep Work.md")).unwrap();
        assert_eq!(body, "two");
        let leftovers: Vec<_> = fs::read_dir(dir.path().join("Ideas"))
            .unwrap()
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty());
    }

    #[test]
    fn slug_and_unique_ids() {
        assert_eq!(slugify("Deep Work: rules"), "deep-work-rules");
        assert_eq!(slugify("  "), "note");
        let dir = vault();
        assert_eq!(
            unique_id(dir.path(), "Ideas/Deep Work"),
            "Ideas/Deep Work-2"
        );
    }

    #[test]
    fn pdf_paths_reject_traversal_hidden_and_other_extensions() {
        let dir = vault();
        for id in [
            "../escape.pdf",
            "Books/../../escape.pdf",
            "/etc/passwd.pdf",
            "Books/./x.pdf",
            "Books//x.pdf",
            "C:/windows/x.pdf",
            "~/.ssh/id.pdf",
            "Books\\x.pdf",
            ".cortex/x.pdf",
            "Books/.hidden.pdf",
            "Books/x.md",
            "Books/x",
        ] {
            assert!(pdf_path(dir.path(), id).is_err(), "should reject {id}");
        }
        let ok = pdf_path(dir.path(), "Books/Some Book.PDF").unwrap();
        assert!(ok.ends_with("Books/Some Book.PDF"));
    }

    #[test]
    fn pdf_write_read_delete_and_unique_ids() {
        let dir = vault();
        let bytes = b"%PDF-1.4\nbody";
        let id = unique_pdf_id(dir.path(), "Books/Some Book");
        assert_eq!(id, "Books/Some Book.pdf");
        let path = write_pdf(dir.path(), &id, bytes).unwrap();
        assert!(path.ends_with("Books/Some Book.pdf"));
        assert_eq!(read_pdf(dir.path(), &id).unwrap(), bytes);
        assert_eq!(
            unique_pdf_id(dir.path(), "Books/Some Book"),
            "Books/Some Book-2.pdf"
        );

        delete_note(dir.path(), "Ideas/Deep Work").unwrap();
        assert!(!dir.path().join("Ideas/Deep Work.md").exists());
        assert!(matches!(
            delete_note(dir.path(), "Ideas/Deep Work"),
            Err(Error::NotFound)
        ));
        delete_note(dir.path(), &id).unwrap();
        assert!(!path.exists());
        assert!(matches!(read_pdf(dir.path(), &id), Err(Error::NotFound)));
    }

    #[test]
    fn pdf_size_limit_is_enforced() {
        let dir = vault();
        let big = vec![0u8; MAX_PDF_BYTES as usize + 1];
        assert!(matches!(
            write_pdf(dir.path(), "Books/Big.pdf", &big),
            Err(Error::TooLarge { .. })
        ));
    }

    #[test]
    fn pdf_marks_round_trip_and_remove() {
        let dir = vault();
        assert!(read_pdf_marks(dir.path()).unwrap().is_none());
        let store = r#"{"version":1,"files":{"Books/A.pdf":{"pages":2,"marks":[{"id":"m1","page":1}]},"Books/B.pdf":{"pages":1,"marks":[]}}}"#;
        write_pdf_marks(dir.path(), store).unwrap();
        assert_eq!(read_pdf_marks(dir.path()).unwrap().as_deref(), Some(store));
        remove_pdf_marks(dir.path(), "Books/A.pdf").unwrap();
        let after = read_pdf_marks(dir.path()).unwrap().unwrap();
        let value: serde_json::Value = serde_json::from_str(&after).unwrap();
        assert!(value["files"].get("Books/A.pdf").is_none());
        assert!(value["files"].get("Books/B.pdf").is_some());
        // Removing from a missing store is a no-op.
        let other = tempfile::tempdir().unwrap();
        remove_pdf_marks(other.path(), "Books/A.pdf").unwrap();
    }

    #[test]
    fn pdf_marks_refuse_oversized_and_symlinked_store() {
        let dir = vault();
        let big = "x".repeat(MAX_MARKS_BYTES as usize + 1);
        assert!(matches!(
            write_pdf_marks(dir.path(), &big),
            Err(Error::TooLarge { .. })
        ));
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            fs::create_dir_all(outside.path().join("real")).unwrap();
            fs::write(outside.path().join("real/pdf-marks.json"), "{}").unwrap();
            std::os::unix::fs::symlink(outside.path().join("real"), dir.path().join(".cortex"))
                .unwrap();
            assert!(read_pdf_marks(dir.path()).is_err());
            assert!(write_pdf_marks(dir.path(), "{}").is_err());
        }
    }
}
