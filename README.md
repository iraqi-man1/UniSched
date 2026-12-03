<p align="center"><img src="docs/assets/banner.svg" alt="UniSched — exam invigilation, hall by hall" width="100%"></p>

<p align="center">
  <a href="https://github.com/iraqi-man1/UniSched/releases/latest"><img src="https://img.shields.io/badge/%E2%AC%87%20Download%20for%20Windows-2e7d57?style=for-the-badge&logo=windows&logoColor=white" alt="Download for Windows"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/iraqi-man1/UniSched?color=2e7d57&label=version" alt="version">
  <img src="https://img.shields.io/github/downloads/iraqi-man1/UniSched/total?color=2e7d57" alt="downloads">
  <img src="https://img.shields.io/github/actions/workflow/status/iraqi-man1/UniSched/ci.yml?label=CI" alt="CI">
  <img src="https://img.shields.io/badge/Tauri-2-24c8db?logo=tauri&logoColor=white" alt="Tauri 2">
  <img src="https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/Python-3.12-3776ab?logo=python&logoColor=white" alt="Python">
  <img src="https://img.shields.io/badge/100%25-offline-1d2a22" alt="offline">
  <img src="https://img.shields.io/badge/lang-%D8%B9%D8%B1%D8%A8%D9%8A%20%C2%B7%20English-e6c36a" alt="Arabic and English">
</p>

<p align="center"><img src="docs/assets/screenshots/distribution.png" alt="UniSched — distribution screen" width="92%"></p>

UniSched builds the invigilation plan for an exam session. You enter the department's staff, the places and halls with their seating rows, and how many invigilators each hall needs. UniSched then fills every hall, either automatically or by drag and drop, and prints a ready-to-sign PDF or an editable Word file with your logo.

## Contents

- [✨ In motion](#-in-motion)
- [📝 What you can do](#-what-you-can-do)
- [🔧 How it works](#-how-it-works)
- [💡 Why this technology](#-why-this-technology)
- [🚀 Get started](#-get-started)
- [🛠️ Build it yourself](#️-build-it-yourself)
- [🗂️ Project structure](#️-project-structure)
- [📚 Documentation](#-documentation)

## ✨ In motion

| | |
|:-:|:-:|
| <img src="docs/assets/screenshots/halls.png" width="100%"><br>**Places and halls:** each place holds its halls, with floor and invigilator count | <img src="docs/assets/screenshots/hall-editor.png" width="100%"><br>**Seating structure:** each row is a stage, subject or specialty |
| <img src="docs/assets/screenshots/staff.png" width="100%"><br>**Staff:** role, specialty, exempt in one click | <img src="docs/assets/screenshots/ground-floor.png" width="100%"><br>**Ground floor only:** pregnant staff are placed only in ground-floor halls |
| <img src="docs/assets/screenshots/reports.png" width="100%"><br>**Print and export:** your logo, headers and signatures, with a live preview | <img src="docs/assets/screenshots/dark-english.png" width="100%"><br>**Dark theme, English and side bar** |

## 📝 What you can do

| Area | What |
|---|---|
| **Staff** | Add people with a role: head of department, rapporteur, employee or teacher. Add a specialty and phone. Paste a whole list from Excel. |
| **Exempt** | Exempt a person with one switch, with an optional reason. Exempt people never appear in any distribution choice, and exempting someone removes them from their hall. |
| **Ground floor only** | Mark a person "حامل" (pregnant). She is then placed only in ground-floor halls, both by hand and by auto-distribution. |
| **Places** | Group halls by place, e.g. "البناية الجديدة" or "فوق النادي". Move halls between places. Switch a place or a single hall on or off for an exam: halls that are off are not distributed or printed. |
| **Halls** | Add many halls at once. Set each hall's floor (ground, first, second…) and how many invigilators it needs. Duplicate and reorder halls. |
| **Seating rows** | Each row is a stage, subject, specialty or an empty row, with its seat count. A live seat map shows the result. You can copy one structure to other halls. |
| **Distribution** | One button distributes every location, or only the ones you tick. Auto-fill takes teachers first, then the other roles you tick, and shuffles every session. With the own-department rule (on by default), nobody invigilates a hall that seats their own specialty, by hand or automatically. You can also assign by hand or with drag and drop, swap and move people, and undo any step. No one is ever in two halls. |
| **Export** | Export to **PDF** or editable **Word**, in Arabic or English. The distribution sheet lists hall, seats, and each invigilator on their own line with a place to sign (the seating structure is optional). Choose up to two logos, header lines, title, date, notes, signatures, orientation and font size. Three layouts: the distribution sheet, a card per hall, or the staff list. **Excel** export is also available. |
| **Your data** | Everything is kept in a local SQLite file. You can back up and restore it, and see an activity log. |
| **Updates** | Updates come from GitHub releases and are checked with SHA-256 before installing. |

## 🔧 How it works

```mermaid
flowchart LR
  UI["React UI<br/>(Arabic / English)"] -- "invoke engine_call" --> Rust["Tauri 2 shell<br/>(Rust)"]
  Rust -- "JSON lines over stdin/stdout" --> Py["Python engine<br/>staff · halls · distribution · reports"]
  Py --> DB[("SQLite<br/>unisched.db")]
  Py --> Files["PDF · Word · Excel"]
```

1. **Enter:** add staff and mark the exempt and ground-floor-only people. Add places and halls with their floor and seating rows.
2. **Distribute:** press auto-distribute, or drag people into halls. The engine enforces every rule (no exempt people, no duplicates, ground floor only, no overfilled hall), whatever the UI sends.
3. **Print:** choose a layout, add your logo and signatures, then export to PDF or Word.

## 💡 Why this technology

| Choice | Why |
|---|---|
| **Tauri 2** | Small installer, native window, no bundled Chromium; per-user install without admin rights. |
| **React + TypeScript + Tailwind 4** | Every component is custom (no native widgets). Typed Arabic and English text. |
| **Python engine** | reportlab and python-docx produce correct Arabic PDF and Word output (shaping and bidi). The distribution rules are tested with pytest. |
| **SQLite** | One local file, transactional, easy to back up. Nothing leaves the computer. |

## 🚀 Get started

1. Download the installer from [Releases](https://github.com/iraqi-man1/UniSched/releases/latest) and run it. Admin rights are not needed.
2. The installer is not code-signed yet. If Windows SmartScreen appears, choose **More info → Run anyway**.
3. Open UniSched and press **Try an example** on the home page to see a filled session, or start with your own staff list ([template](samples/staff-template.csv)).

## 🛠️ Build it yourself

Requirements: Node 20+, Python 3.12, Rust (stable), and on Windows the WebView2 runtime.

```bash
cd engine && python -m pip install -e . -c constraints.txt && python -m pytest -q
```

```bash
cd app && npm ci && npm run build
```

Run in the browser without Tauri, as a localhost-only engine serving the built UI:

```bash
./scripts/start-web.sh
```

Desktop build (freezes the engine with PyInstaller, then bundles it):

```bash
./scripts/build-engine.sh && cd app && npx tauri build
```

On Windows use `scripts\build-engine.ps1` and `scripts\start-web.bat`. CI builds the NSIS and MSI installers on every tag `v*` and publishes them with SHA-256 sums.

## 🗂️ Project structure

```
app/                 React UI + Tauri shell (src-tauri/)
  src/components/    ui/ (custom components) · shell/ (title bar, navigation, palette)
  src/pages/         Dashboard · Staff · Halls · Distribution · Reports · Settings · Updates
engine/              Python engine sidecar
  unisched/db/       SQLite schema and migrations
  unisched/services/ staff · locations · halls · distribution · reports · data · updates
  unisched/rpc/      JSON-RPC server (stdio + localhost web)
  tests/             pytest
scripts/             build and run helpers
samples/             staff list template
docs/                guide, architecture, roadmap, research
.github/             CI, release notes, issue templates
```

## 📚 Documentation

- [دليل الاستخدام (Arabic user guide)](docs/GUIDE.ar.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Research and licences](docs/RESEARCH.md)
- [Changelog](CHANGELOG.md)

<details>
<summary><b>بالعربي</b></summary>

**UniSched** هو برنامج لتوزيع المراقبين على قاعات الامتحانات، ويعمل بدون إنترنت.

- تُدخل الملاك وصفة كل شخص: رئيس قسم، مقرر قسم، موظف، تدريسي.
- تؤشّر المعفيين، وهؤلاء لا يظهرون أبداً في التوزيع.
- تؤشّر الحوامل، وهؤلاء يُوزَّعن على قاعات الطابق الأرضي فقط.
- تُضيف المواقع (مثل البناية الجديدة أو فوق النادي) وقاعاتها، مع طابق كل قاعة وتركيب صفوفها: مرحلة أو مادة أو اختصاص.
- يوزّع البرنامج المراقبين تلقائياً أو بالسحب والإفلات، بدون تكرار.
- تطبع ملف PDF أو Word قابلاً للتعديل، فيه شعارك وترويستك وتواقيعك.

التفاصيل في [README.ar.md](README.ar.md).

</details>

---

<p align="center">Designed and built by <b>Ali Ahmed</b> · Computer engineer from Iraq<br><sub>Designed by Eng. Ali Ahmed Ali</sub></p>
