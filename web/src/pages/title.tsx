import { AnyTitle } from '../title/any';

/** The page a title's own address opens (SPEC §8.3). */
export const TitlePage = ({ id }: { id: string }) => <AnyTitle id={id} />;
