import { Fragment, type ReactNode } from 'react';

/** The small Markdown subset replies use. Builds React elements only, so nothing is injected as HTML. */
const inline = (text: string): ReactNode[] =>
  text.split(/(\*\*.+?\*\*|`[^`]+`|~~.+?~~|\*[^*\s][^*]*\*)/g).map((part, i) =>
    /^\*\*.+\*\*$/.test(part) ? <strong key={i}>{part.slice(2, -2)}</strong>
    : /^`.+`$/.test(part) ? <code key={i} className="rounded bg-orange-50 px-1">{part.slice(1, -1)}</code>
    : /^~~.+~~$/.test(part) ? <del key={i} className="text-muted">{part.slice(2, -2)}</del>
    : /^\*.+\*$/.test(part) ? <em key={i}>{part.slice(1, -1)}</em>
    : part);

export default function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) {
      blocks.push(<p key={blocks.length}>{paragraph.map((line, i) => <Fragment key={i}>{i > 0 && <br />}{inline(line)}</Fragment>)}</p>);
      paragraph = [];
    }
    if (list) {
      const Tag = list.ordered ? 'ol' : 'ul';
      blocks.push(<Tag key={blocks.length} className={`space-y-1 pl-5 ${list.ordered ? 'list-decimal' : 'list-disc'}`}>{list.items.map((item, i) => <li key={i}>{inline(item)}</li>)}</Tag>);
      list = null;
    }
  };
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*(?:([-*•])|\d+[.)])\s+(.*)$/);
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    if (item) {
      const ordered = !item[1];
      if (paragraph.length || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [] };
      list.items.push(item[2]);
    } else if (heading) { flush(); blocks.push(<p key={blocks.length} className="font-bold">{inline(heading[1])}</p>); }
    else if (!line.trim()) flush();
    else { if (list) flush(); paragraph.push(line); }
  }
  flush();
  return <div className="space-y-2 leading-relaxed">{blocks}</div>;
}
