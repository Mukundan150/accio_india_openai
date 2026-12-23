import { Fragment, type ReactNode } from 'react';
import { dishesInLine, type Suggestion } from '../suggestions';

// The model marks bold with **. Odd-numbered pieces are the marked ones; React escapes all of them.
const bold = (text: string): ReactNode[] => text.split(/\*\*(.+?)\*\*/g).map((part, n) => (n % 2 ? <strong key={n}>{part}</strong> : part));

interface Props { content: string; dishes: Suggestion[]; disabled: boolean; onPick: (dish: Suggestion) => void }

/** A reply whose suggested dishes can be clicked: the whole line for one dish, or each name when a line has several. */
export default function ReplyText({ content, dishes, disabled, onPick }: Props) {
  return content.split('\n').map((line, n) => {
    const found = dishesInLine(line, dishes);
    if (!found.length) return <Fragment key={n}>{bold(line)}{'\n'}</Fragment>;
    const label = (d: Suggestion) => `Order ${d.name} from ${d.restaurant}`;
    if (found.length === 1) {
      return (
        <button key={n} type="button" disabled={disabled} title={label(found[0])} onClick={() => onPick(found[0])}
          className="my-1 block w-full cursor-pointer rounded-lg border border-orange-200 px-2 py-1 text-left hover:bg-orange-50 disabled:cursor-default">
          {bold(line)}
        </button>
      );
    }
    const names = found.map((d) => d.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return (
      <Fragment key={n}>
        {line.replaceAll('**', '').split(new RegExp(`(${names.join('|')})`, 'i')).map((part, i) => {
          const dish = found.find((d) => d.name.toLowerCase() === part.toLowerCase());
          return dish
            ? <button key={i} type="button" disabled={disabled} title={label(dish)} onClick={() => onPick(dish)} className="cursor-pointer font-semibold text-brand-dark underline disabled:cursor-default">{part}</button>
            : part;
        })}
        {'\n'}
      </Fragment>
    );
  });
}
