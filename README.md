# A11y Mermaid Studio

Transform Mermaid diagrams into WCAG 2.2 AA-compliant, meaningfully accessible SVGs.

## What This Is

This is a browser-native tool that post-processes Mermaid-generated SVGs to:
- Apply proper accessibility semantics per [Carie Fisher's Pattern 11](https://cariefisher.com/a11y-svg-updated/) (`<svg>` + `role="img"` + `<title>` + `<desc>` + `aria-labelledby`)
- Enforce required metadata (title and description)
- Validate contrast ratios in both light and dark modes
- Support direct SVG export for standalone use

**This is not a Mermaid fork.** It's an accessibility layer on top of Mermaid's standard output.

## Getting Started

### Online (No Installation)

Visit the live site: https://mgifford.github.io/a11y-mermaid-studio/

### Local Development

```bash
# Clone the repository
git clone https://github.com/mgifford/a11y-mermaid-studio.git
cd a11y-mermaid-studio

# Start local server
python3 -m http.server 8008

# Open http://localhost:8008 in your browser
```

## How to Use

1. **Write Mermaid code** with required accessibility annotations:
   ```mermaid
   graph TD
       A[Start] --> B[Process] --> C[End]
   
   %%accTitle My Workflow
   %%accDescr A simple three-step workflow diagram
   ```

2. **Click "Render Diagram"** to generate an accessible SVG
3. **Preview in light/dark modes** to validate contrast
4. **Click "Export SVG"** to download the accessible diagram

## Required Annotations

Every diagram **must** have:

```
%%accTitle Brief title (max 100 chars)
%%accDescr Detailed description explaining the diagram content and purpose
```

These are injected into the SVG as `<title>` and `<desc>` elements, which are essential for screen reader users.

## Technical Stack

- **Zero build step:** Runs entirely in the browser via ES Modules and CDNs
- **Mermaid:** Loaded from CDN (pinned version)
- **Accessibility:** Based on normative specifications (Watson, Fisher, W3C)
- **Theme support:** Light/dark mode with contrast validation
- **AI Enhancement:** Optional local AI (Chrome's Gemini Nano) for narrative improvement
- **Testing:** Vitest + Axe + Pa11y for quality assurance

## Narrative Generation Support

The tool automatically generates accessible prose narratives for diagram types:

### AI-Enhanced Narratives (Optional) 🤖

In **Chrome 148+** on desktop, the app can optionally use Chrome's built-in AI (Gemini Nano) to:
- Review narrative accuracy
- Improve clarity for your target audience
- Adapt technical detail level
- **100% private—all processing happens locally in your browser**

See [AI_ENHANCED_NARRATIVES.md](./AI_ENHANCED_NARRATIVES.md) for complete details.

#### Setting Up Local AI

No browser flag is needed. Turn on **Enhance with AI** next to the diagram narrative. If the browser does not have its AI model yet, this downloads it, and the page shows the progress. Chrome removes a model that has not been used for 45 days; turn the setting on again to download it again.

Chrome [requires](https://developer.chrome.com/docs/ai/get-started#requirements):
- Chrome 148 or later on Windows 10 or 11, macOS 13 or later, Linux, or ChromeOS on a Chromebook Plus
- At least 22 GB of free disk space
- A GPU with more than 4 GB of memory, or 16 GB of RAM and 4 CPU cores

Edge offers the same Prompt API with its own model as a [preview](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/prompt-api).

The app asks the browser for a model that supports English.

**If the setting says "Unavailable"**, open the browser console and run:
- `checkBrowserAIStatus()`: says whether the browser and device support local AI
- `A11yMermaidAI.getAvailability()`: shows what the app detected
- `A11yMermaidAI.getUsage()`: shows AI usage in this visit

In Chrome, `chrome://on-device-internals` shows the state of the model and any errors. Organisations can also block built-in AI by policy.

**Application Works Without AI**: All diagram rendering and accessibility features work perfectly without local AI. AI enhancement is purely optional and additive.

### Fully Implemented (8 types)

| Type | Narrative | Example Output |
|------|-----------|-----------------|
| **Flowchart** | Describes nodes and flow paths | "Flow path: [Start] → [Process] → [End]" |
| **Gantt** | Projects phases, tasks, and status tags | "Project timeline with 3 phases: Planning (2 tasks), Development (3 tasks), Deploy (1 critical task)" |
| **User Journey** | Steps with satisfaction tracking | "User journey: 5 steps from Awareness → Purchase with overall satisfaction: 😊" |
| **Pie Chart** | Data breakdown with percentages | "Data distribution: Item A (50%), Item B (30%), Item C (20%)" |
| **Class Diagram** | Classes, methods, and relationships | "System classes: Customer, Order, Product with inheritance and associations" |
| **Mind Map** | Hierarchical structure | "Central concept with 3 main branches and 12 sub-topics" |
| **Timeline** | Chronological events | "Timeline spanning 2020-2025 with 8 major milestones" |
| **XY Chart** | Data series and axes | "Chart showing 3 data series across 10 data points" |

### Generic Fallback (15 types)

All other MermaidJS diagram types receive a **structural description** including:
- Element count (nodes/entities/participants)
- Connection count (edges/relationships/arrows)
- Section count (subgraphs/phases)
- Total content lines

**Types with generic fallback**: Sequence, State, ER Diagram, Git Graph, C4, Quadrant, Requirement, ZenUML, Sankey, Block, Packet, Kanban, Architecture, Radar, Treemap

**SVG Accessibility**: All 23 diagram types include proper semantic structure (`role="img"`, `<title>`, `<desc>`, `aria-labelledby`) regardless of narrative depth.

See [MERMAID_DIAGRAM_TYPES.md](./MERMAID_DIAGRAM_TYPES.md) for complete reference and [GENERIC_NARRATIVE_FALLBACK.md](./GENERIC_NARRATIVE_FALLBACK.md) for fallback implementation details.

## Architecture

### Core Files
- `index.html` — Semantic HTML structure
- `app.js` — Application logic (ES modules)
- `mermaid-theme.js` — Diagram colours for the light and dark themes
- `styles.css` — Light/dark mode styling

### Test Suite
```bash
npm test                  # Run all tests
npm run test:regression   # Regression tests
npm run test:features     # Feature integration tests
npm run test:accessibility # Accessibility validation
npm run test:browser      # Contrast, axe, focus and reflow in Chromium
npm run qa                # Full QA suite (tests + axe + pa11y)
```

### QA Commands
```bash
npm run axe    # WCAG 2.2 Level AA automated checks
npm run pa11y  # Additional accessibility validation
```

## Documentation

**Key Reference Documents:**

- [ACCESSIBILITY.md](./ACCESSIBILITY.md) — Project accessibility commitment, AI agent instructions, conformance statement, and known gaps
- [MERMAID_DIAGRAM_TYPES.md](./MERMAID_DIAGRAM_TYPES.md) — Complete reference for all 23 Mermaid diagram types, narrative generation strategies, and implementation guidance
- [MERMAID_DIAGRAM_TYPES.json](./MERMAID_DIAGRAM_TYPES.json) — Machine-readable reference with syntax details, narrative readiness assessment, and organization by category/complexity
- [AGENTS.md](./AGENTS.md) — Detailed agent instructions, development guidelines, and normative references

**Normative References:**
- [Léonie Watson's "Accessible SVG flowcharts"](https://tink.uk/accessible-svg-flowcharts/)
- [Carie Fisher's "Accessible SVGs: Perfect Patterns For Screen Reader Users"](https://cariefisher.com/a11y-svg-updated/)
- [Deque's "Creating Accessible SVGs"](https://www.deque.com/blog/creating-accessible-svgs/)
- [Smashing Magazine's "Accessible SVGs: Inclusiveness Beyond Patterns"](https://www.smashingmagazine.com/2020/03/accessible-svgs-inclusiveness-beyond-patterns/)
- [Deque University's svg-img-alt axe rule](https://dequeuniversity.com/rules/axe/4.11/svg-img-alt)
- [Accesify's "SVG Accessibility: Icons, Graphics & Screen Reader Friendly"](https://www.accesify.io/blog/svg-accessibility-icons-graphics-screen-reader-friendly/)
- [iamvector's "9 Ways to Enhance Accessibility in SVG Icon Design"](https://iamvector.com/blog/9-ways-to-enhance-accessibility-in-svg-icon-design/)
- [dev.to/accessibly_speaking's "How to Make SVGs Accessible: A Short Guide"](https://dev.to/accessibly_speaking/how-to-make-svgs-accessible-a-short-guide-1ope)

**Project Specifications:**
- [MERMAID_ACCESSIBILITY_BEST_PRACTICES.md](./MERMAID_ACCESSIBILITY_BEST_PRACTICES.md)
- [MERMAID_TRANSFORMATION_BEST_PRACTICES.md](./MERMAID_TRANSFORMATION_BEST_PRACTICES.md)

## Sample Diagrams

The `samples/` directory contains examples of properly annotated Mermaid diagrams:
- Flowcharts
- State diagrams
- Sequence diagrams
- Gantt charts

Each sample is tracked in `samples/manifest.json` for regression testing.

## Development Workflow

1. Run `npm test` before making changes (establish baseline)
2. Make changes to `app.js`, `styles.css`, or `index.html`
3. Run `npm test` after each significant change
4. Test manually in browser
5. Run `npm run qa` for full accessibility validation
6. Commit only when all tests pass

## Deployment to GitHub Pages

The site automatically deploys to GitHub Pages when you push to `main`:

1. Repository must be named `a11y-mermaid-studio`
2. Enable Pages in repository Settings
3. Source: `Deploy from branch` → `main` / root
4. Site will be live at: `https://mgifford.github.io/a11y-mermaid-studio/`

## License

AGPL-3.0-or-later — See LICENSE file for full text.

This project uses the GNU Affero General Public License (AGPL-3.0) to ensure that improvements and modifications remain accessible to all users. When using this software as part of a web service or application, you must make your modified source code available to users of that service.

## Contributing

See `AGENTS.md` for contribution expectations. All accessibility regressions are treated as bugs.

---

**Built with principles from:**
- Léonie Watson (accessibility patterns)
- Carie Fisher (pattern testing)
- Ashley Sheridan (flowchart semantics)
- Deque (multi-context accessible SVG patterns and axe rules)
- Smashing Magazine (animated SVG and context-aware accessibility)
- W3C WAI (ARIA and WCAG standards)
