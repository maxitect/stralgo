import { conversionStats, reachesTarget, type Tally } from './stats.js';

type Row = { id: string; type: string; name: string };
type Props = Awaited<ReturnType<typeof conversionStats>> & { rows: Row[]; date: Intl.DateTimeFormat };

const percent = (part: number, whole: number) => `${Math.round((100 * part) / whole)}%`;

const share = (tally: Tally) =>
  tally.started ? `${tally.shownFirst} of ${tally.started} (${percent(tally.shownFirst, tally.started)})` : 'none started';

// The two rows of a pair share a name, so the type tells them apart
const rowName = (row: Row, rows: Row[]) =>
  rows.some((other) => other.name === row.name && other.id !== row.id)
    ? `${row.name} (${row.type === 'movie' ? 'films' : 'series'})`
    : row.name;

export const StatsPage = ({ weeks, byRow, measure, trailing, rows, date }: Props) => {
  const heads = weeks.map((week) => <th scope="col">{date.format(new Date(week))}</th>);
  return (
    <>
      <h1>Stats</h1>
      <p>
        <strong>Shown in a row before the first play, last four weeks: {share(trailing)}.</strong>
        {trailing.started > 0 && ` Target of one in three ${reachesTarget(trailing) ? 'reached' : 'not reached'}.`}
      </p>
      <h2>Newly started titles that a row had shown</h2>
      <div style="overflow-x:auto">
        <table>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              {heads}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Shown first</th>
              {measure.map((week) => (
                <td>
                  {share(week)}
                  {reachesTarget(week) && ', reached'}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <h2>Titles opened of titles shown, by row</h2>
      <div style="overflow-x:auto">
        <table>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              {heads}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr>
                <th scope="row">{rowName(row, rows)}</th>
                {weeks.map((week) => {
                  const cell = byRow.find((one) => one.week === week && one.rowId === row.id);
                  return <td>{cell ? `${cell.opened} of ${cell.shown} (${percent(cell.opened, cell.shown)})` : '–'}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
};
