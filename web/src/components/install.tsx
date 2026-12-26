const Steps = ({ phone, steps }: { phone: string; steps: string[] }) => (
  <div className="flex flex-col gap-1.5">
    <h3 className="font-semibold">{phone}</h3>
    <ol className="list-decimal pl-5 text-sm text-muted-foreground">
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  </div>
);

/** How to put the pages on a phone's home screen. Hidden in the app that is already there. */
export const InstallSteps = () => (
  <details className="rounded-lg border bg-card px-4 [@media(display-mode:standalone)]:hidden">
    <summary className="flex min-h-12 cursor-pointer items-center font-semibold">Install it on your phone</summary>
    <div className="flex flex-col gap-4 pb-4 min-[900px]:flex-row min-[900px]:gap-10">
      <Steps
        phone="iPhone"
        steps={[
          'Open this page in Safari.',
          'Tap Share. You may find it behind the ⋯ button.',
          'Tap Add to Home Screen, then Add.',
          'Open it from the Home Screen and sign in once more.',
        ]}
      />
      <Steps
        phone="Android"
        steps={['Open this page in Chrome.', 'Tap the ⋮ menu.', 'Tap Add to Home screen or Install app, then Install.']}
      />
    </div>
  </details>
);
