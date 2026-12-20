//! Check stable GitHub releases and save verified platform packages locally.
//! Installation is a separate, explicit Windows-only action.
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Command;
#[cfg(windows)]
use std::time::Duration;

use serde::Serialize;

use crate::version;

const FEED_URL: &str = "https://github.com/thijnperd/obsidian-cortex/releases.atom";
const DOWNLOAD_BASE: &str = "https://github.com/thijnperd/obsidian-cortex/releases/download";

/// The JSON the browser sees.
#[derive(Debug, Clone, Serialize)]
pub struct Check {
    pub current: String,
    pub latest: Option<String>,
    pub available: bool,
    pub url: Option<String>,
    pub can_install: bool,
    pub asset: Option<String>,
    pub disabled: bool,
    pub error: Option<String>,
}

impl Check {
    pub fn failed(message: impl Into<String>) -> Check {
        Check {
            current: version::VERSION.to_string(),
            latest: None,
            available: false,
            url: None,
            can_install: false,
            asset: None,
            disabled: false,
            error: Some(message.into()),
        }
    }

    pub fn disabled() -> Check {
        Check {
            current: version::VERSION.to_string(),
            latest: None,
            available: false,
            url: None,
            can_install: false,
            asset: None,
            disabled: true,
            error: Some("Offline mode is enabled; update checks are disabled".to_string()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Semver {
    major: u64,
    minor: u64,
    patch: u64,
}

fn parse_version(tag: &str) -> Option<Semver> {
    let trimmed = tag.trim().trim_start_matches(['v', 'V']);
    // A prerelease or rolling build is not something to push at a user.
    if trimmed.contains('-') || trimmed.contains('+') {
        return None;
    }
    let mut parts = trimmed.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(Semver {
        major,
        minor,
        patch,
    })
}

impl Semver {
    fn text(&self) -> String {
        format!("{}.{}.{}", self.major, self.minor, self.patch)
    }
}

/// Newest stable tag in a release Atom feed, with its release page.
fn latest_from_feed(feed: &str) -> Option<(Semver, String)> {
    let mut best: Option<(Semver, String)> = None;
    for line in feed.lines() {
        let Some(href) = link_href(line) else {
            continue;
        };
        let Some((_, tag)) = href.rsplit_once("/releases/tag/") else {
            continue;
        };
        let Some(version) = parse_version(tag) else {
            continue;
        };
        if best.as_ref().is_none_or(|(current, _)| version > *current) {
            best = Some((version, href.to_string()));
        }
    }
    best
}

fn link_href(line: &str) -> Option<&str> {
    let start = line.find("href=\"")? + "href=\"".len();
    let rest = &line[start..];
    let end = rest.find('"')?;
    Some(&rest[..end])
}

/// Read the release feed. Any failure is reported, never guessed around.
pub fn check() -> Check {
    let feed = match curl(FEED_URL) {
        Ok(feed) => feed,
        Err(error) => return Check::failed(error),
    };
    let Some((latest, url)) = latest_from_feed(&feed) else {
        return Check::failed("No stable release found");
    };
    let current = parse_version(version::VERSION);
    let available = current.is_none_or(|current| latest > current);
    Check {
        current: version::VERSION.to_string(),
        latest: Some(latest.text()),
        available,
        url: Some(url),
        can_install: available && cfg!(windows),
        asset: package_name(&latest.text()),
        disabled: false,
        error: None,
    }
}

fn package_name(version: &str) -> Option<String> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Some(format!("CortexSetup-{version}.exe")),
        ("macos", "aarch64") => Some("cortex-macos-arm64.tar.gz".into()),
        ("linux", "x86_64") => Some("cortex-linux-x86_64.tar.gz".into()),
        _ => None,
    }
}

fn verify(path: &Path, expected: &str) -> Result<(), String> {
    let mut file = std::fs::File::open(path).map_err(|e| format!("Cannot read package: {e}"))?;
    let mut digest = Sha256::new();
    std::io::copy(&mut file, &mut digest).map_err(|e| format!("Cannot verify package: {e}"))?;
    if !format!("{:x}", digest.finalize()).eq_ignore_ascii_case(expected) {
        return Err("Checksum mismatch. Nothing was installed.".into());
    }
    Ok(())
}

// Publish only complete, verified downloads. Never replace a user's existing file.
fn save_package(
    destination: &Path,
    expected: &str,
    fetch: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    if destination.try_exists().map_err(|e| e.to_string())? {
        return verify(destination, expected).map_err(|_| {
            format!(
                "Move the existing file at {} before retrying.",
                destination.display()
            )
        });
    }
    let directory = destination.parent().ok_or("Missing download folder")?;
    std::fs::create_dir_all(directory)
        .map_err(|e| format!("Cannot create download folder: {e}"))?;
    let temp = tempfile::NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
    fetch(temp.path())?;
    verify(temp.path(), expected)?;
    temp.persist_noclobber(destination)
        .map_err(|e| format!("Cannot save download: {e}"))?;
    Ok(())
}

pub fn download(requested: &str, install: bool) -> Result<String, String> {
    if install && !cfg!(windows) {
        return Err("This platform uses a downloadable archive.".into());
    }
    let (release, _) = latest_from_feed(&curl(FEED_URL)?).ok_or("No stable release found")?;
    let version = release.text();
    if requested != version
        || parse_version(version::VERSION).is_none_or(|current| release <= current)
    {
        return Err("The release changed. Check for updates again.".into());
    }
    let name = package_name(&version).ok_or("No package for this platform")?;
    let base = format!("{DOWNLOAD_BASE}/v{version}");
    let manifest = if cfg!(target_os = "macos") {
        format!("{name}.sha256")
    } else {
        "SHA256SUMS.txt".into()
    };
    let expected = lookup_sum(&curl(&format!("{base}/{manifest}"))?, &name)
        .ok_or("The release has no checksum for this package yet. Try again later.")?;
    let directory = dirs::download_dir()
        .or_else(|| dirs::home_dir().map(|p| p.join("Downloads")))
        .ok_or("Cannot find the Downloads folder")?;
    let file: PathBuf = directory.join(format!("Cortex-{version}")).join(&name);
    if install {
        // Recheck the file immediately before execution, even after a successful download.
        verify(&file, &expected)?;
        #[cfg(windows)]
        {
            Command::new(&file)
                .args([
                    "/VERYSILENT",
                    "/SUPPRESSMSGBOXES",
                    "/NORESTART",
                    "/CLOSEAPPLICATIONS",
                ])
                .spawn()
                .map_err(|e| format!("Cannot start the installer: {e}"))?;
            std::thread::spawn(|| {
                std::thread::sleep(Duration::from_millis(1500));
                std::process::exit(0);
            });
        }
        return Ok(format!(
            "Installing Cortex {version}. Cortex will reopen when installation finishes."
        ));
    }
    save_package(&file, &expected, |temp| {
        curl_to(&format!("{base}/{name}"), temp)
    })?;
    Ok(format!("Verified and saved to {}", file.display()))
}

fn lookup_sum(body: &str, name: &str) -> Option<String> {
    body.lines().find_map(|line| {
        let mut parts = line.split_whitespace();
        let hash = parts.next()?;
        let file = parts.next()?.trim_start_matches('*');
        (file.eq_ignore_ascii_case(name)
            && hash.len() == 64
            && hash.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| hash.to_string())
    })
}

fn curl(url: &str) -> Result<String, String> {
    let output = Command::new(curl_binary())
        .args([
            "-q",
            "--proto",
            "=https",
            "-fsSL",
            "--max-time",
            "20",
            "--retry",
            "1",
            "-H",
            "User-Agent: cortex-updater",
            url,
        ])
        .output()
        .map_err(|_| "curl is not available to check for updates".to_string())?;
    if !output.status.success() {
        return Err(format!("GitHub did not answer ({})", output.status));
    }
    String::from_utf8(output.stdout)
        .map_err(|_| "GitHub answered with something that is not text".to_string())
}

fn curl_to(url: &str, file: &Path) -> Result<(), String> {
    let output = Command::new(curl_binary())
        .args([
            "-q",
            "--proto",
            "=https",
            "-fsSL",
            "--max-time",
            "300",
            "--retry",
            "2",
            "--max-filesize",
            "536870912",
            "-o",
        ])
        .arg(file)
        .args(["-H", "User-Agent: cortex-updater", url])
        .output()
        .map_err(|_| "curl is not available to download the update".to_string())?;
    if !output.status.success() {
        return Err(format!("could not download the update ({})", output.status));
    }
    Ok(())
}

fn curl_binary() -> &'static str {
    if cfg!(windows) {
        "curl.exe"
    } else {
        "curl"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_sort_numerically() {
        assert!(parse_version("v0.10.0") > parse_version("v0.9.9"));
        assert!(parse_version("0.8.0") > parse_version("v0.7.0"));
        assert_eq!(
            parse_version("v1.2.3"),
            Some(Semver {
                major: 1,
                minor: 2,
                patch: 3
            })
        );
        assert_eq!(parse_version("latest"), None);
        assert_eq!(parse_version("v0.8.0-beta.1"), None);
        assert_eq!(parse_version("v0.8"), None);
    }

    #[test]
    fn feed_picks_the_newest_stable_tag() {
        let feed = r#"<?xml version="1.0"?>
<feed>
  <entry><link rel="alternate" type="text/html" href="https://github.com/thijnperd/obsidian-cortex/releases/tag/latest"/></entry>
  <entry><link rel="alternate" type="text/html" href="https://github.com/thijnperd/obsidian-cortex/releases/tag/v2.4.0"/></entry>
  <entry><link rel="alternate" type="text/html" href="https://github.com/thijnperd/obsidian-cortex/releases/tag/v2.5.1"/></entry>
  <entry><link rel="alternate" type="text/html" href="https://github.com/thijnperd/obsidian-cortex/releases/tag/v3.0.0"/></entry>
  <entry><link rel="alternate" type="text/html" href="https://github.com/thijnperd/obsidian-cortex/releases/tag/v3.0.1-beta.1"/></entry>
  <entry><link rel="alternate" type="text/html" href="https://github.com/thijnperd/obsidian-cortex/releases/tag/v4.0.0"/></entry>
</feed>"#;
        let (latest, url) = latest_from_feed(feed).unwrap();
        assert_eq!(latest.text(), "4.0.0");
        assert!(url.ends_with("/releases/tag/v4.0.0"));
    }

    #[test]
    fn download_only_publishes_verified_files_and_never_overwrites() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("package");
        let sum = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        let write = |path: &Path| std::fs::write(path, b"abc").map_err(|e| e.to_string());
        assert!(save_package(&file, "bad", write).is_err());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        save_package(&file, sum, write).unwrap();
        save_package(&file, sum, |_| panic!("already downloaded")).unwrap();
        std::fs::write(&file, b"mine").unwrap();
        assert!(save_package(&file, sum, write).is_err());
        assert_eq!(std::fs::read(file).unwrap(), b"mine");
    }

    #[test]
    fn sums_file_names_the_installer() {
        let body = "aaaa  CortexSetup-0.8.0.exe\nbbbb *cortex-windows-x86_64.zip\n";
        assert_eq!(lookup_sum(body, "CortexSetup-0.8.0.exe"), None);
        let long = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  CortexSetup-0.8.0.exe";
        assert_eq!(
            lookup_sum(long, "CortexSetup-0.8.0.exe").as_deref(),
            Some("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
        );
    }

    #[test]
    fn disabled_reports_offline_without_available_update() {
        let check = Check::disabled();
        assert!(check.disabled);
        assert!(!check.available);
        assert!(!check.can_install);
        assert!(check.error.is_some());
    }
}
