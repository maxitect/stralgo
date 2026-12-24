import { raw } from 'hono/html';
import type { householdRows } from '../addon/rows.js';
import type { latestRunItems } from '../db/latest-run.js';

type Run = Awaited<ReturnType<typeof latestRunItems>>;
type Item = NonNullable<Run>['items'][number];

const COMPONENTS = ['taste', 'quality', 'freshness', 'intent', 'curator', 'people', 'decay'] as const satisfies readonly (keyof Item)[];
const TYPE_NAMES = { movie: 'films', series: 'series' };

const style = `
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 40rem; padding: 0 12px; }
  ol { padding-left: 2rem; }
  li { border-top: 1px solid #8886; padding: 8px 0; }
  li p { margin: 0 0 4px; }
  dl { display: flex; flex-wrap: wrap; gap: 0 12px; margin: 0; font-size: 14px; font-variant-numeric: tabular-nums; }
  dl div { display: flex; gap: 4px; }
  dd { margin: 0; }
`;

const figure = (value: number | null) => value?.toFixed(3) ?? '–';

/** The rows the run holds, in home-board order, each under its configured name. */
function sections(items: Item[], rows: ReturnType<typeof householdRows>) {
  const found = Map.groupBy(items, (item) => item.rowId);
  const order = [...rows.map((row) => row.id).filter((id) => found.has(id)), ...found.keys()];
  return [...new Set(order)].map((id) => {
    const row = rows.find((one) => one.id === id);
    // A film row and a series row share a name
    const paired = row && rows.filter((one) => one.name === row.name).length > 1;
    const title = !row ? id : paired ? `${row.name}: ${TYPE_NAMES[row.type]}` : row.name;
    return { id, title, items: found.get(id)! };
  });
}

export function RowsPage({ run, rows, date }: { run: Run; rows: ReturnType<typeof householdRows>; date: Intl.DateTimeFormat }) {
  if (!run) return <p>No run yet. The rows appear after the first rebuild.</p>;
  return (
    <>
      <style>{raw(style)}</style>
      <p>Latest run: {date.format(run.run.createdAt)}</p>
      {sections(run.items, rows).map(({ id, title, items }) => {
        // Its score is the cosine to the anchor, which no other row's score compares with (SPEC §6.8)
        const anchored = id === 'because';
        return (
        <section>
          <h2>{title}</h2>
          {anchored && <p>This row is in order of similarity to the one title watched. Its figures do not compare with another row's.</p>}
          <ol>
            {items.map((item) => (
              <li value={item.rank}>
                <p>
                  <strong>{item.name}</strong> · {anchored ? 'similarity' : 'score'} {figure(item.score)}
                </p>
                <p>{item.reason}</p>
                {!anchored && (
                  <dl>
                    {COMPONENTS.map((component) => (
                      <div>
                        <dt>{component}</dt>
                        <dd>{figure(item[component])}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            ))}
          </ol>
        </section>
        );
      })}
      {run.offTaste.length > 0 && (
        <section>
          <h2>Picks left out as off taste</h2>
          <p>Each scored no higher than the pool median of the viewers it was picked for.</p>
          <ul>
            {run.offTaste.map((pick) => (
              <li>{pick.name}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
