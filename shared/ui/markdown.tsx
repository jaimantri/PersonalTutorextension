/** Minimal, safe markdown renderer.
 *
 * Builds React elements directly (React escapes all text), so LLM output can
 * never inject HTML/scripts into the webview or extension window.
 * Supports: paragraphs, headings, fenced code blocks, inline code, bold,
 * italic, ordered/unordered lists, and simple tables (execution traces).
 */

import katex from "katex";
import React from "react";

let keyCounter = 0;
const nextKey = () => `md-${keyCounter++}`;

/** Render LaTeX via KaTeX. KaTeX escapes its input, so this stays injection-safe. */
function renderTex(tex: string, displayMode: boolean): React.ReactNode {
  try {
    const html = katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: false,
    });
    return displayMode ? (
      <div className="md-math-block" key={nextKey()} dangerouslySetInnerHTML={{ __html: html }} />
    ) : (
      <span className="md-math-inline" key={nextKey()} dangerouslySetInnerHTML={{ __html: html }} />
    );
  } catch {
    return displayMode ? (
      <pre key={nextKey()}>
        <code>{tex}</code>
      </pre>
    ) : (
      <code key={nextKey()}>{tex}</code>
    );
  }
}

/** Parse inline markdown (`code`, $math$, **bold**, *italic*) into React nodes. */
export function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Order matters: code first so its contents are left untouched, then math.
  const pattern = /(`[^`]+`)|(\$[^\s$][^$\n]*\$)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("`")) {
      nodes.push(<code key={nextKey()}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("$")) {
      const tex = token.slice(1, -1);
      // Guard against prices like "$5 and $10": real math shouldn't end with a space.
      if (tex.trim() === tex) nodes.push(renderTex(tex, false));
      else nodes.push(token);
    } else if (token.startsWith("**")) {
      nodes.push(<strong key={nextKey()}>{renderInline(token.slice(2, -2))}</strong>);
    } else {
      nodes.push(<em key={nextKey()}>{renderInline(token.slice(1, -1))}</em>);
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

const isTableRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
const isTableSeparator = (line: string) => /^\s*\|[\s\-:|]+\|\s*$/.test(line);

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/** Parse a markdown body into block-level React elements. */
export function renderMarkdown(body: string): React.ReactNode[] {
  const lines = body.split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === "") {
      i++;
      continue;
    }

    // Horizontal rule — sections already have visual separation, skip it
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      i++;
      continue;
    }

    // Display math block: $$...$$ (single line or multi-line)
    if (line.trim().startsWith("$$")) {
      const single = /^\$\$(.+?)\$\$\s*$/.exec(line.trim());
      if (single) {
        blocks.push(renderTex(single[1], true));
        i++;
        continue;
      }
      const texLines: string[] = [];
      const opener = line.trim().slice(2);
      if (opener) texLines.push(opener);
      i++;
      let closed = false;
      while (i < lines.length) {
        const end = lines[i].indexOf("$$");
        if (end !== -1) {
          if (lines[i].slice(0, end).trim()) texLines.push(lines[i].slice(0, end));
          i++;
          closed = true;
          break;
        }
        texLines.push(lines[i]);
        i++;
      }
      if (closed) {
        blocks.push(renderTex(texLines.join("\n"), true));
      } else {
        // Still streaming — show the raw TeX until the closing $$ arrives.
        blocks.push(
          <pre key={nextKey()}>
            <code>{texLines.join("\n")}</code>
          </pre>
        );
      }
      continue;
    }

    // Fenced code block
    if (line.trimStart().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        code.push(lines[i]);
        i++;
      }
      i++; // skip closing fence (or run past end while streaming)
      blocks.push(
        <pre key={nextKey()} data-lang={lang || undefined}>
          <code>{code.join("\n")}</code>
        </pre>
      );
      continue;
    }

    // Sub-heading inside a section body (### Title, #### Title, ...)
    const heading = /^\s*(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <h4 className="md-heading" key={nextKey()}>
          {renderInline(heading[2].replace(/\*\*/g, ""))}
        </h4>
      );
      i++;
      continue;
    }

    // Table
    if (isTableRow(line)) {
      const rows: string[][] = [];
      let hasHeader = false;
      while (i < lines.length && isTableRow(lines[i])) {
        if (isTableSeparator(lines[i])) {
          hasHeader = rows.length > 0;
        } else {
          rows.push(splitRow(lines[i]));
        }
        i++;
      }
      const headerRow = hasHeader ? rows[0] : undefined;
      const bodyRows = hasHeader ? rows.slice(1) : rows;
      blocks.push(
        <div className="md-table-wrap" key={nextKey()}>
          <table>
            {headerRow && (
              <thead>
                <tr>
                  {headerRow.map((cell) => (
                    <th key={nextKey()}>{renderInline(cell)}</th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {bodyRows.map((row) => (
                <tr key={nextKey()}>
                  {row.map((cell) => (
                    <td key={nextKey()}>{renderInline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: React.ReactNode[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(<li key={nextKey()}>{renderInline(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>);
        i++;
      }
      blocks.push(<ul key={nextKey()}>{items}</ul>);
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: React.ReactNode[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(
          <li key={nextKey()}>{renderInline(lines[i].replace(/^\s*\d+[.)]\s+/, ""))}</li>
        );
        i++;
      }
      blocks.push(<ol key={nextKey()}>{items}</ol>);
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoted.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      blocks.push(<blockquote key={nextKey()}>{renderMarkdown(quoted.join("\n"))}</blockquote>);
      continue;
    }

    // Paragraph: consume until a blank line or the start of another block type
    const para: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("$$") &&
      !lines[i].trimStart().startsWith("```") &&
      !/^\s*(#{1,6})\s+/.test(lines[i]) &&
      !isTableRow(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(<p key={nextKey()}>{renderInline(para.join(" "))}</p>);
  }

  return blocks;
}
