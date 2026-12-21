import sanitizeHtml from 'sanitize-html';
import { learningTextParts } from '@/lib/lms/learning-links';

/**
 * Sanitize user-generated or DB-sourced HTML for safe rendering.
 * Allows basic formatting tags, strips scripts, event handlers, and dangerous attributes.
 */
export function sanitizeRichHtml(input: string, linkLearningText = false): string {
  const ancestors: string[] = [];
  const sanitized = sanitizeHtml(input, {
    ...(linkLearningText ? {
      // Run only over already-sanitized markup; keep entity-containing URLs
      // in one text chunk. The final pass uses normal entity decoding.
      parser: { decodeEntities: false },
      onOpenTag: (name: string) => { ancestors.push(name); },
      onCloseTag: () => { ancestors.pop(); },
      textFilter: (text: string) => {
        if (ancestors.some(tag => ['a', 'code', 'pre'].includes(tag))) return text;
        // sanitize-html supplies escaped text. Decode ampersands for query
        // strings, then escape the attribute again; never decode arbitrary HTML.
        return learningTextParts(text).map(part => {
          if (!part.href || /&(?:#\w+|[a-z]+);/i.test(part.href.replaceAll('&amp;', '&'))) return part.text;
          const href = part.href.replaceAll('&amp;', '&').replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
          return `<a href="${href}">${part.text}</a>`;
        }).join('');
      },
    } : {}),
    allowedTags: [
      'p',
      'br',
      'strong',
      'b',
      'em',
      'u',
      's',
      'blockquote',
      'ul',
      'ol',
      'li',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'a',
      'code',
      'pre',
      'span',
      'div',
      'section',
      'article',
      'details',
      'summary',
      'dl',
      'dt',
      'dd',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'img',
      'hr',
      'sub',
      'sup',
    ],
    allowedAttributes: {
      '*': ['id'],
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height'],
      span: ['class', 'style'],
      div: ['class', 'style'],
      section: ['class', 'aria-label'],
      article: ['class'],
      details: ['class', 'open'],
      summary: ['class'],
      code: ['class'],
      pre: ['class'],
      // Table styling — lesson content uses inline styles for borders and spacing.
      // Restricting to safe CSS properties only (no url(), no expression()).
      table: ['style', 'border', 'cellpadding', 'cellspacing', 'width', 'class'],
      td: ['colspan', 'rowspan', 'style', 'class'],
      th: ['colspan', 'rowspan', 'style', 'class'],
      tr: ['style', 'class'],
      thead: ['style', 'class'],
      tbody: ['style', 'class'],
      p: ['style', 'class'],
      h2: ['class'],
      h3: ['class'],
      h4: ['class'],
      ul: ['class'],
      ol: ['class'],
      li: ['class'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesAppliedToAttributes: ['href', 'src'],
    // Strip dangerous CSS values from style attributes while keeping layout styles.
    allowedStyles: {
      '*': {
        // Allow safe layout and typography properties only
        color: [/^#[0-9a-fA-F]{3,6}$/, /^rgb\(/, /^[a-z]+$/],
        'background-color': [/^#[0-9a-fA-F]{3,6}$/, /^rgb\(/, /^[a-z]+$/],
        border: [/.*/],
        'border-collapse': [/.*/],
        'border-color': [/^#[0-9a-fA-F]{3,6}$/, /^rgb\(/, /^[a-z]+$/],
        'border-style': [/.*/],
        'border-width': [/.*/],
        'border-top': [/.*/],
        'border-bottom': [/.*/],
        'border-left': [/.*/],
        'border-right': [/.*/],
        padding: [/.*/],
        'padding-top': [/.*/],
        'padding-bottom': [/.*/],
        'padding-left': [/.*/],
        'padding-right': [/.*/],
        margin: [/.*/],
        'margin-top': [/.*/],
        'margin-bottom': [/.*/],
        width: [/.*/],
        'max-width': [/.*/],
        'min-width': [/.*/],
        'text-align': [/^(left|right|center|justify)$/],
        'font-weight': [/.*/],
        'font-style': [/^(normal|italic|oblique)$/],
        'vertical-align': [/.*/],
        'white-space': [/.*/],
      },
    },
    transformTags: {
      a: (_name, attributes) => {
        const { target: _target, ...rest } = attributes;
        const internal = rest.href?.startsWith('#') || (rest.href?.startsWith('/') && !rest.href.startsWith('//'));
        return { tagName: 'a', attribs: { ...rest, rel: 'noopener noreferrer', ...(internal ? {} : { target: '_blank' }) } };
      },
    },
  });
  // Reapply the normal sanitizer to generated anchors as well as authored HTML.
  return linkLearningText ? sanitizeRichHtml(sanitized) : sanitized;
}

/** Lesson prose can contain pasted URLs as well as existing authored anchors. */
export function sanitizeLessonHtml(input: string): string {
  return sanitizeRichHtml(sanitizeRichHtml(input), true);
}
