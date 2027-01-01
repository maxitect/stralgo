import { sql } from 'drizzle-orm';
import { boolean, check, pgEnum, pgTable, timestamp, unique } from 'drizzle-orm/pg-core';
import { householdId, ofHousehold } from './households.js';

// SPEC §8.3, "AI features": the three that use a language model, and who may run them
export const aiFeature = pgEnum('ai_feature', ['curator', 'dossier_refresh', 'categories']);
// `api`: the Claude API, called by the scheduler. `host`: Claude Code on the server, whose script asks for the work.
// `jev`: TypeSafe's classification model, called by the scheduler too. It writes no text, so it is for the categories alone
export const aiProvider = pgEnum('ai_provider', ['api', 'host', 'jev']);

const time = (name: string) => timestamp(name, { withTimezone: true, precision: 3 }).notNull().defaultNow();

// What the admin chose in the app. A feature without a row is as `config.json` has it
export const aiChoices = pgTable(
  'ai_choices',
  {
    feature: aiFeature('feature').primaryKey(),
    enabled: boolean('enabled').notNull(),
    provider: aiProvider('provider').notNull(),
    // No run that was due before this is made up for
    chosenAt: time('chosen_at'),
    householdId: householdId(),
  },
  // As text: a value cannot be used in the transaction that adds it to the enum
  (table) => [
    check('ai_choices_jev_check', sql`${table.provider}::text <> 'jev' or ${table.feature} = 'categories'`),
    ofHousehold(),
    unique('ai_choices_household_feature_unique').on(table.householdId, table.feature),
  ],
);

// When the server's script last asked whether a feature has work for it, whatever the answer was
export const aiHostReports = pgTable('ai_host_reports', {
  feature: aiFeature('feature').primaryKey(),
  reportedAt: time('reported_at'),
});
