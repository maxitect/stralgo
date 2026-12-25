/** A link that says what is behind it. */
export const RowLink = ({ href, title, about }: { href: string; title: string; about: string }) => (
  <li>
    <a href={href} className="flex flex-col gap-0.5 rounded-lg border bg-card px-4 py-3.5 hover:bg-accent min-[900px]:h-full">
      <b className="font-semibold">{title}</b>
      <span className="text-sm text-muted-foreground">{about}</span>
    </a>
  </li>
);
