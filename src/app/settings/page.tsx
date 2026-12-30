"use client";

import Link from "next/link";
import { useEffect } from "react";
import { ThemeSettingsPanel } from "@/components/theme-settings";
import { InstallAppCard } from "@/components/install-app-card";
import { AiSettingsPanel } from "@/components/ai-settings";
import { AiInstructionsPanel } from "@/components/ai-instructions-panel";
import { BuildInfoPanel } from "@/components/build-info-panel";
import { ActivityPanel } from "@/components/activity-panel";
import { DataSourcesPanel } from "@/components/data-sources";
import { DatabaseFilePanel } from "@/components/database-file-panel";
import { DataDeletionPanel } from "@/components/data-deletion";
import { PeopleSettingsPanel } from "@/components/people-settings";
import { TargetSettingsPanel } from "@/components/target-settings";
import { getMasterPrompt, getTargetRules } from "@/lib/db/settings";
import { getPurgePreview } from "@/lib/db/purge";
import { getProfile } from "@/lib/db/profile";
import { getHousehold, listPeople, personDeletionCounts } from "@/lib/db/people";
import { getActivePerson } from "@/lib/person-server";
import { targetsFor } from "@/lib/targets";
import { aiStatus } from "@/lib/ai/client";
import { recentActivity } from "@/lib/ai/activity";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { Rise } from "@/components/motion/reveal";
import { readAiConfig } from "@/lib/ai/config";
import { getActivityRetentionEnabled, pruneActivityLogs } from "@/lib/activity-retention";
import { useDbData } from "@/lib/client-store";

export default function SettingsPage() {
  // Housekeeping runs after the first paint, not during render: a stale
  // ledger must never stop someone from changing their settings.
  useEffect(() => {
    if (!getActivityRetentionEnabled()) return;
    try {
      pruneActivityLogs();
    } catch {
      // Ignore a ledger that cannot be pruned.
    }
  }, []);

  const data = useDbData(() => {
    const person = getActivePerson();
    const rules = getTargetRules(person.id);
    return {
      person,
      rules,
      recommended: targetsFor(getProfile(person.id), { ...rules, overrides: {} }),
      householdName: getHousehold().name,
      people: listPeople({ includeArchived: true }).map((member) => ({
        id: member.id,
        displayName: member.displayName,
        archivedAt: member.archivedAt,
        counts: personDeletionCounts(member.id),
      })),
      activePeople: listPeople().map((member) => ({
        id: member.id,
        displayName: member.displayName,
      })),
      status: aiStatus(),
      config: readAiConfig() ?? {},
      activity: recentActivity(),
      retentionEnabled: getActivityRetentionEnabled(),
      masterPrompt: getMasterPrompt(),
      purgePreview: getPurgePreview("person", person.id),
    };
  }, []);

  const { person } = data;

  return (
    <PageShell className="legible-copy">
      <div className="mb-4">
        <PageHeader
          title="Settings"
          kicker="People · targets · appearance"
          lead={
            <>
              Appearance is local to this browser. Recommended targets come from{" "}
              <Link href="/profile" className="underline underline-offset-2 hover:text-ink">
                {person.displayName}&apos;s profile
              </Link>
              ; the thresholds and overrides below sit on top of them.
            </>
          }
        />
      </div>

      <Rise delay={0.05}>
        <PeopleSettingsPanel
          activePersonId={person.id}
          householdName={data.householdName}
          people={data.people}
        />
      </Rise>
      <Rise delay={0.1} className="mt-6">
        <TargetSettingsPanel
          key={person.id}
          personId={person.id}
          personName={person.displayName}
          initial={data.rules}
          recommended={data.recommended}
        />
      </Rise>
      <Rise delay={0.15} className="mt-6">
        <ThemeSettingsPanel />
      </Rise>
      <Rise delay={0.18} className="mt-6">
        <InstallAppCard />
      </Rise>
      <Rise delay={0.2} className="mt-6">
        <AiSettingsPanel status={data.status} config={data.config} />
      </Rise>
      <Rise delay={0.22} className="mt-6">
        <DataSourcesPanel />
      </Rise>
      <Rise delay={0.24} className="mt-6">
        <ActivityPanel
          id="activity"
          activity={data.activity}
          scrollable
          retentionEnabled={data.retentionEnabled}
        />
      </Rise>
      <Rise delay={0.27} className="mt-6">
        <AiInstructionsPanel initial={data.masterPrompt} />
      </Rise>
      <Rise delay={0.3} className="mt-6">
        <BuildInfoPanel />
      </Rise>
      <Rise delay={0.33} className="mt-6">
        <DatabaseFilePanel />
      </Rise>
      <Rise delay={0.35} className="mt-6">
        <DataDeletionPanel key={person.id} initialPreview={data.purgePreview} />
      </Rise>
    </PageShell>
  );
}
