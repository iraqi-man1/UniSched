# Research and licences

## Arabic in PDF and Word

- reportlab does no shaping or bidi of its own. Text goes through `arabic-reshaper`, which produces presentation forms, then through `python-bidi`, which produces visual order. Wrapping happens before the bidi step, so line breaks fall between words in reading order.
- Word handles shaping itself. The document marks sections, paragraphs (`w:bidi`), runs (`w:rtl`) and tables (`w:bidiVisual`) as right-to-left.

## Third-party components

| Component | Licence |
|---|---|
| Tauri 2 | MIT / Apache-2.0 |
| React, Vite | MIT |
| Tailwind CSS | MIT |
| lucide-react (icons) | ISC |
| class-variance-authority, clsx, tailwind-merge | Apache-2.0 / MIT / MIT |
| IBM Plex Sans Arabic (font) | SIL OFL 1.1 (`engine/assets/fonts/OFL.txt`) |
| Noto Kufi Arabic (font, via @fontsource) | SIL OFL 1.1 |
| reportlab | BSD |
| python-docx | MIT |
| openpyxl | MIT |
| arabic-reshaper | MIT |
| python-bidi | LGPL-3.0 (used as an unmodified library) |
| pypdfium2 / PDFium | Apache-2.0 / BSD-3-Clause |
| PyInstaller (build only) | GPL-2.0 with bootloader exception |
