import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

/**
 * Preprocess Confluence storage format HTML into standard HTML
 * so that Turndown can convert it properly.
 */
function preprocessConfluenceHtml(html: string): string {
  // Code blocks with language
  html = html.replace(
    /<ac:structured-macro\s[^>]*ac:name="code"[^>]*>[\s\S]*?<ac:parameter\s[^>]*ac:name="language"[^>]*>([\s\S]*?)<\/ac:parameter>[\s\S]*?<ac:plain-text-body><!\[CDATA\[([\s\S]*?)\]\]><\/ac:plain-text-body>[\s\S]*?<\/ac:structured-macro>/g,
    (_, lang, code) =>
      `<pre><code class="language-${lang.trim()}">${code}</code></pre>`,
  );

  // Code blocks without language
  html = html.replace(
    /<ac:structured-macro\s[^>]*ac:name="code"[^>]*>[\s\S]*?<ac:plain-text-body><!\[CDATA\[([\s\S]*?)\]\]><\/ac:plain-text-body>[\s\S]*?<\/ac:structured-macro>/g,
    (_, code) => `<pre><code>${code}</code></pre>`,
  );

  // Info, note, warning, tip panels
  html = html.replace(
    /<ac:structured-macro\s[^>]*ac:name="(info|note|warning|tip)"[^>]*>[\s\S]*?<ac:rich-text-body>([\s\S]*?)<\/ac:rich-text-body>[\s\S]*?<\/ac:structured-macro>/g,
    (_, type, content) =>
      `<blockquote><p><strong>${type.charAt(0).toUpperCase() + type.slice(1)}:</strong></p>${content}</blockquote>`,
  );

  // Expand macros (collapsible sections)
  html = html.replace(
    /<ac:structured-macro\s[^>]*ac:name="expand"[^>]*>[\s\S]*?(?:<ac:parameter\s[^>]*ac:name="title"[^>]*>([\s\S]*?)<\/ac:parameter>)?[\s\S]*?<ac:rich-text-body>([\s\S]*?)<\/ac:rich-text-body>[\s\S]*?<\/ac:structured-macro>/g,
    (_, title, content) => {
      const heading = title ? `<p><strong>${title.trim()}</strong></p>` : "";
      return `${heading}${content}`;
    },
  );

  // Table of contents macro → remove
  html = html.replace(
    /<ac:structured-macro\s[^>]*ac:name="toc"[^>]*>[\s\S]*?<\/ac:structured-macro>/g,
    "",
  );

  // Confluence images
  html = html.replace(
    /<ac:image[^>]*>[\s\S]*?<ri:attachment\s+ri:filename="([^"]*)"[^/]*\/>[\s\S]*?<\/ac:image>/g,
    (_, filename) => `<img src="${filename}" alt="${filename}" />`,
  );

  // Confluence links to pages
  html = html.replace(
    /<ac:link>[\s\S]*?<ri:page\s+ri:content-title="([^"]*)"[^/]*\/>[\s\S]*?(?:<ac:plain-text-link-body><!\[CDATA\[([\s\S]*?)\]\]><\/ac:plain-text-link-body>)?[\s\S]*?<\/ac:link>/g,
    (_, title, linkText) => `<a href="#">${linkText || title}</a>`,
  );

  // Emoticons
  html = html.replace(
    /<ac:emoticon\s+ac:name="([^"]*)"[^/]*\/>/g,
    (_, name) => `:${name}:`,
  );

  // Strip remaining ac: and ri: elements
  html = html.replace(/<\/?ac:[^>]*>/g, "");
  html = html.replace(/<\/?ri:[^>]*>/g, "");

  // --- Table cleanup for Turndown GFM compatibility ---

  // Remove <colgroup>...</colgroup> (not needed for markdown)
  html = html.replace(/<colgroup>[\s\S]*?<\/colgroup>/g, "");

  // Remove Confluence-specific attributes from HTML elements
  html = html.replace(/\s+ac:local-id="[^"]*"/g, "");
  html = html.replace(/\s+local-id="[^"]*"/g, "");
  html = html.replace(/\s+data-layout="[^"]*"/g, "");

  // Handle self-closing <p /> inside table cells FIRST (empty cells in Confluence)
  // Must run before <p>...</p> unwrapping because <p[^>]*> also matches <p />
  html = html.replace(
    /(<t[hd][^>]*>)\s*<p[^>]*\/>\s*(<\/t[hd]>)/g,
    "$1$2",
  );

  // Unwrap <p> inside table cells — block elements in cells break GFM table conversion
  // Replace <td><p>content</p></td> → <td>content</td> (same for <th>)
  html = html.replace(
    /(<t[hd][^>]*>)\s*<p[^>]*>([\s\S]*?)<\/p>\s*(<\/t[hd]>)/g,
    "$1$2$3",
  );

  return html;
}

/**
 * Post-process markdown to fix formatting issues.
 */
function postprocessMarkdown(md: string): string {
  // Strip trailing whitespace from every line (MD009)
  md = md.replace(/[ \t]+$/gm, "");

  // Fix nested list indentation: 4-space multiples → 2-space multiples (MD007)
  // Must run BEFORE list marker spacing fix
  md = md.replace(/^( {2,})([-*+] |\d+\. )/gm, (_, spaces, marker) => {
    const newIndent = " ".repeat(Math.ceil(spaces.length / 2));
    return `${newIndent}${marker}`;
  });

  // Fix list marker spacing for unordered lists, including indented (MD030)
  md = md.replace(/^(\s*[-*+]) {2,}/gm, "$1 ");

  // Fix list marker spacing for ordered lists, including indented (MD030)
  md = md.replace(/^(\s*\d+\.) {2,}/gm, "$1 ");

  // Fix sub-item indentation under ordered lists (MD007)
  // Halving produces 2-space indent, but ordered markers ("1. ") are 3 chars
  // wide, so nested content must be indented at least 3 spaces.
  {
    const lines = md.split("\n");
    let parentIsOrdered = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\d+\. /.test(line)) {
        parentIsOrdered = true;
      } else if (/^[-*+] /.test(line)) {
        parentIsOrdered = false;
      } else if (line.trim() !== "" && !/^\s/.test(line)) {
        parentIsOrdered = false;
      } else if (parentIsOrdered && /^ {2}/.test(line)) {
        lines[i] = ` ${line}`;
      }
    }
    md = lines.join("\n");
  }

  // Remove blank lines between a list item and its nested sub-list
  // Without this, parsers treat the sub-list as a separate top-level list
  md = md.replace(
    /^(\s*(?:[-*+]|\d+\.)\s.+)\n\n+(\s+[-*+] |\s+\d+\. )/gm,
    "$1\n$2",
  );

  // Remove blank lines between sibling items in nested (indented) lists
  // Turndown inserts blank lines between <li> items; in nested lists this
  // breaks the nesting relationship and triggers MD007/MD032
  md = md.replace(
    /^(\s+(?:[-*+]|\d+\.)\s.+)\n\n+(\s+(?:[-*+]|\d+\.)[ ])/gm,
    "$1\n$2",
  );

  // Fix empty table cells: "| ··|" → "| |" for MD060 compact style
  md = md.replace(/\| {2,}\|/g, "| |");

  // Unescape intraword underscores: agent\_interviews → agent_interviews
  // GFM does not treat underscores between word characters as emphasis markers,
  // so Turndown's escaping is unnecessary and hurts readability.
  md = md.replace(/(\w)\\_(\w)/g, "$1_$2");

  // Collapse excessive blank lines (3+ → 2)
  md = md.replace(/\n{3,}/g, "\n\n");

  return `${md.trim()}\n`;
}

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
});

turndown.use(gfm);

export function convertHtml(html: string): string {
  const preprocessed = preprocessConfluenceHtml(html);
  const markdown = turndown.turndown(preprocessed);
  return postprocessMarkdown(markdown);
}
