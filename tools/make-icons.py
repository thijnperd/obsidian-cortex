#!/usr/bin/env python3
"""Export the supplied monograph for desktop, installer and web.

Run python tools/make-icons.py with Pillow and resvg-py installed.
"""

from io import BytesIO
from pathlib import Path

from PIL import Image
from resvg_py import svg_to_bytes

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "assets" / "icons"
WEB = ROOT / "web"
SIZE = 1024
LIGHT = "#f4e8d5"
INK = "#10131a"
SOURCE = (ICONS / "new_monograph.svg").read_text(encoding="utf-8")


def monograph(color: str, plate: bool = False) -> str:
    mark = "\n".join(line.rstrip() for line in SOURCE.replace("currentColor", color).splitlines() if line.strip())
    if not plate:
        return mark
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">'
        '<rect width="32" height="32" rx="7" fill="#10131a"/>'
        '<rect x=".4" y=".4" width="31.2" height="31.2" rx="6.6" '
        'fill="none" stroke="#353947" stroke-width=".8"/>'
        + mark.replace("<svg ", '<svg x="4" y="4" ', 1) + "</svg>"
    )


def render(svg: str, size: int) -> Image.Image:
    # Preserve the SVG luminance mask around the centre star at tray sizes.
    side = max(512, size)
    png = svg_to_bytes(svg_string=svg, width=side, height=side)
    return Image.open(BytesIO(png)).convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)


def plated(size: int) -> Image.Image:
    return render(monograph(LIGHT, plate=True), size)


def save_png(image: Image.Image, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, "PNG")
    print(f"  {path.relative_to(ROOT)}")


def main():
    ICONS.mkdir(parents=True, exist_ok=True)
    print("mark + plate")
    master = plated(SIZE)
    save_png(master, ICONS / "cortex-1024.png")
    for size in (512, 256, 128, 96, 64, 48, 40, 32, 24, 20, 16):
        image = plated(size)
        save_png(image, ICONS / f"cortex-{size}.png")

    print("windows .ico")
    ico_sizes = [(16, 16), (20, 20), (24, 24), (32, 32), (40, 40),
                 (48, 48), (64, 64), (128, 128), (256, 256)]
    master.save(ICONS / "cortex.ico", "ICO", sizes=ico_sizes)
    print("  assets/icons/cortex.ico")
    master.save(ROOT / "installer" / "cortex.ico", "ICO", sizes=ico_sizes)
    print("  installer/cortex.ico")
    master.save(WEB / "favicon.ico", "ICO", sizes=[(16, 16), (32, 32), (48, 48)])
    print("  web/favicon.ico")

    print("macos .icns")
    master.save(
        ICONS / "cortex.icns",
        "ICNS",
        sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)],
    )
    print("  assets/icons/cortex.icns")

    print("tray + window")
    light64 = render(monograph(LIGHT), 64)
    save_png(light64, ICONS / "tray-light-64.png")
    light32 = render(monograph(LIGHT), 32)
    save_png(light32, ICONS / "tray-light-32.png")
    (ICONS / "tray-light-32.rgba").write_bytes(light32.tobytes())

    dark64 = render(monograph(INK), 64)
    save_png(dark64, ICONS / "tray-dark-64.png")
    dark32 = render(monograph(INK), 32)
    save_png(dark32, ICONS / "tray-dark-32.png")
    (ICONS / "tray-dark-32.rgba").write_bytes(dark32.tobytes())

    window64 = plated(64)
    save_png(plated(256), ICONS / "cortex-window.png")
    (ICONS / "cortex-window-64.rgba").write_bytes(window64.tobytes())

    print("web")
    (WEB / "logo.svg").write_text(monograph(LIGHT), encoding="utf-8")
    print("  web/logo.svg")
    (WEB / "favicon.svg").write_text(monograph(LIGHT, plate=True), encoding="utf-8")
    print("  web/favicon.svg")
    save_png(plated(180), WEB / "apple-touch-icon.png")


if __name__ == "__main__":
    main()
