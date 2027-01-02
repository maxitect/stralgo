/** The licence of stralgo, and where the source of what runs here is (SPEC §10.9). */
export const SourceLine = ({ url }: { url: string }) => (
  <p className="text-sm">
    stralgo is under the GNU Affero General Public License, version 3.{' '}
    <a className="underline" href={url} referrerPolicy="no-referrer" rel="noreferrer" target="_blank">
      Source code
    </a>
    .
  </p>
);
