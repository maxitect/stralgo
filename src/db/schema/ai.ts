import { boolean, pgEnum, pgTable, timestamp } from 'drizzle-orm/pg-core';

// SPEC §8.3, "AI features": the three that use a language model, and who may run them
export const aiFeature = pgEnum('ai_feature', ['curator', 'dossier_refresh', 'categories']);
// `api`: the Claude API, called by the scheduler. `host`: Claude Code on the server, whose script asks for the work
export const aiProvider = pgEnum('ai_provider', ['api', 'host']);

const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 }).notNull().defaultNow();

// What the admin chose in the app. A feature without a row is as `config.json` has it
export const aiChoices = pgTable('ai_choices', {
  feature: aiFeature('feature').primaryKey(),
  enabled: boolean('enabled').notNull(),
  provider: aiProvider('provider').notNull(),
  // No run that was due before this is made up for
  chosenAt: time('chosen_at'),
});

// When the server's script last asked whether a feature has work for it, whatever the answer was
export const aiHostReports = pgTable('ai_host_reports', {
  feature: aiFeature('feature').primaryKey(),
  reportedAt: time('reported_at'),
});
