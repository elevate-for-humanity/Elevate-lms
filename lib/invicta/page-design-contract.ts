/**
 * The page-design contract carried in every page-building plan
 * prompt (owner defect, Dec 28, 2026).
 *
 * The Mabel's Hearth job proved where a design brief dies: the
 * customer's goal named her colors (warm cream, deep burgundy,
 * gold), her layout (hero, story, menu with prices, hours, call
 * button) and a hero photo — and the plan prompt asked the model
 * only for "the smallest set of files" that "fully achieves the
 * goal", with no word that the brief's specifications were
 * requirements or that the page had to be designed at all. The
 * model complied with the prompt it was given: a khaki page with
 * orange text, the menu as a bare bulleted list, and an <img>
 * pointing at a hero.jpg no file in the delivery contained.
 *
 * This contract is the missing instruction set, shared by the
 * platform lane and the general lane so the two can never drift
 * apart on what a finished page is:
 *   - the goal's explicit specifications are requirements, in the
 *     goal's own values (its colors as hex, its words and prices
 *     verbatim);
 *   - the output is a designed page — palette, hierarchy, styled
 *     components that look like what they are — never a skeleton;
 *   - imagery: photographic imagery is REQUESTED, not faked —
 *     the plan declares each picture in its needs manifest
 *     ("assets") and the platform creates and delivers it as a
 *     real file in the package (owner direction, Dec 28, 2026:
 *     "create the picture"). Decorative art stays inline SVG/CSS.
 *     A reference to anything neither delivered nor declared is
 *     still a phantom — the publish-side gates
 *     (rendered-content.ts) reject any delivery whose local
 *     references do not resolve.
 */
export const PAGE_DESIGN_CONTRACT =
  'DESIGN CONTRACT — when the goal asks for a page, a website or a site, the deliverable is a finished, designed page, never a bare skeleton:\n' +
  '- The goal is the client\u2019s brief and every specification in it is a requirement, not a suggestion: the business name, colors, layout, sections, wording, items, prices, hours, phone numbers and calls to action all appear, exactly as given. When the goal names colors, build the palette from those colors as CSS hex values (backgrounds, headings, text, accents, buttons) — never substitute a different palette.\n' +
  '- Style it like a real business\u2019s finished page: a CSS custom-property palette, clear typographic hierarchy (one large headline, section headings, readable body text), generous spacing, and distinct styled sections. Components look like what they are: a menu or price list is a styled menu — item names and prices in aligned columns on a card or panel — never a bare bulleted list; hours get their own styled block; the main call to action is one large, high-contrast button carrying the exact link (a phone number becomes a tel: link).\n' +
  '- Imagery: when the brief asks for a photo or picture, REQUEST it — declare it in the "assets" manifest of your JSON ({"path":"hero.jpg","prompt":"what the picture must show, in the brief\u2019s own terms","customerOwn":false}) and reference that exact path in the page; the platform creates the picture and delivers it as a real file beside your files. Set "customerOwn":true only when the picture is the customer\u2019s own real material (their logo, their storefront, their face) — the platform creates a labeled stand-in for that class. Decorative art (icons, textures, patterns) is drawn as inline <svg> or pure CSS inside the page. NEVER reference an image path that is neither declared in "assets", nor one you are delivering, nor already in the file list given to you. The only absolute image URLs allowed are ones the goal itself gives you.\n' +
  '- Every src, href and CSS url() in the delivered files must point at something that will exist when the page is served: a file you are delivering, a file already present in the workspace/repository file list given to you, an absolute http(s) URL the goal provided, a data: URI, a tel:/mailto: link, or an in-page #anchor. A reference to anything else fails verification and the whole job is rejected.\n' +
  '- The page is complete and responsive: semantic HTML, a viewport meta tag, and CSS that holds up at phone width. ';
