import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { Rise } from "@/components/motion/reveal";
import { APP_VERSION, RELEASES, releaseDateLabel } from "@/lib/release";

export const metadata = {
  title: "About the numbers · NutriPlan",
  description: "Where the data comes from, how targets are calculated, and what this tool is not.",
};

/**
 * The trust page.
 *
 * Every claim the product makes about a number should be checkable from
 * here: the equation, the source, and the size of the uncertainty. It is
 * deliberately written in plain language and links back to the screens
 * that show the working.
 */
export default function AboutPage() {
  return (
    <PageShell>
      <header>
        <PageHeader
          title="About the numbers"
          kicker="Trust · method · honesty"
          lead="NutriPlan is a planning tool. It helps you see what a meal contains and how a week adds up. It does not diagnose, treat, or replace advice from a clinician or dietitian."
        />
      </header>

      <div className="mt-8 space-y-8">
        <Section
          delay={0.05}
          title="How a target is calculated"
          lead="Targets are derived from your profile every time a page is read. They are not stored, so changing the profile moves the diary and the plan at once."
        >
          <dl className="space-y-3">
            <Row term="Energy">
              Mifflin–St Jeor by default. If you give a body-fat percentage, Katch–McArdle is used
              instead, because lean mass predicts resting energy better than height and weight. The
              result is multiplied by an activity factor, then adjusted by a pace expressed as a
              share of body weight per week.
            </Row>
            <Row term="Safety rails">
              Energy never drops below 1,200 kcal (female) or 1,500 kcal (male), a deficit never
              exceeds 25% of maintenance, and a surplus never exceeds 15%. When a rail applies, the
              profile page shows the rate actually delivered, not the one requested.
            </Row>
            <Row term="Protein">
              Body weight × 1.0 g/kg to maintain, 1.2 g/kg to lose, 1.4 g/kg to gain.
            </Row>
            <Row term="Fat, carbohydrate, fibre, sugars">
              Fat is a ceiling at 30% of energy. Carbohydrate is the energy left after protein and
              fat. Fibre is 14 g per 1,000 kcal. Sugars are capped at 10% of energy — a stricter
              reading than free-sugar guidance, because the field is total sugars.
            </Row>
            <Row term="Minerals and vitamins">
              ICMR–NIN 2020 reference allowances for Indians, banded by sex and age. These are
              population reference values, not a personal prescription, and they are currently
              unverified seed data.
            </Row>
          </dl>

          <p className="mt-4 text-xs leading-relaxed text-muted">
            <Link href="/profile" className="font-medium text-accent underline underline-offset-2">
              Open your profile
            </Link>{" "}
            to see the equation, the activity multiplier and the rails for your own numbers. The
            panel updates as you type; nothing is saved until you press save.
          </p>
        </Section>

        <Section
          delay={0.1}
          title="Why a day and a week are judged differently"
          lead="A daily reference is not always the right window to judge it in."
        >
          <ul className="space-y-3">
            <Role
              label="Hit most days"
              items="Energy, protein"
              body="These steer the plan. Close to target on most days is what matters; one unusual day is not a failure."
            />
            <Role
              label="Reach across the week"
              items="Carbohydrate, fibre, potassium, calcium, iron, zinc, magnesium, vitamins A, C, D, B12, folate, B6"
              body="These are averages over time. A low day is fine if the week adds up, so the day view shows them without a verdict."
            />
            <Role
              label="Stay under across the week"
              items="Fat, total sugars, sodium"
              body="These are ceilings. Going over on one day is not a breach if the week averages out, but the bar turns amber as a signal."
            />
          </ul>
        </Section>

        <Section
          delay={0.15}
          title="When a bar changes colour"
          lead="The colours are a reading aid, not a grade. The exact rules are below, and you can change them."
        >
          <dl className="space-y-3">
            <Row term="Amber">
              An amount that is past the target. Out of the box that is “as soon as it is over”,
              which is why a weekly limit turns amber before it is a problem.
            </Row>
            <Row term="Red">
              An amount at or past 20% over the target. This is the only “clearly past it”
              signal; there is no red for a shortfall.
            </Row>
            <Row term="On target">
              Within ±10% of the reference, either side. Sugars use ±15% because a label value
              is less precise than a weighed ingredient.
            </Row>
            <Row term="Day versus week">
              Energy and protein are judged day by day. Every other nutrient is judged on the
              week total, so a low-fibre Tuesday is grey rather than red. A weekly limit turns
              amber only when the week is over.
            </Row>
            <Row term="Overrides">
              A per-nutrient value replaces the profile recommendation for every day, and the
              week total becomes seven times that value. Clearing it returns to the
              recommendation.
            </Row>
          </dl>

          <p className="mt-4 text-xs leading-relaxed text-muted">
            All of these are editable in{" "}
            <Link href="/settings" className="font-medium text-accent underline underline-offset-2">
              Settings → Status colours and targets
            </Link>
            . Red is kept at or above amber, percentages are clamped to a range the screen can
            explain, and reopening a backup carries the same values. The thresholds change the
            colour and the verdict, never the recommended amount itself.
          </p>
        </Section>

        <Section
          delay={0.2}
          title="Where the food data comes from"
          lead="Built-in foods are a 166-food starter pack extracted from USDA Foundation Foods and SR Legacy, plus twenty hand-entered Indian staples."
        >
          <div className="overflow-hidden rounded-xl border border-line">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-2 text-[10px] uppercase tracking-wider text-faint">
                <tr>
                  <th className="px-3 py-2 font-semibold">Source</th>
                  <th className="px-3 py-2 font-semibold">Used for</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                <tr>
                  <td className="px-3 py-2 text-ink/80">USDA Foundation Foods</td>
                  <td className="px-3 py-2 text-muted">
                    Research-grade analyses of single ingredients · October 2026
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-2 text-ink/80">USDA SR Legacy</td>
                  <td className="px-3 py-2 text-muted">
                    Broad per-100 g reference table · April 2018
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-2 text-ink/80">Curated household staples</td>
                  <td className="px-3 py-2 text-muted">
                    Twenty Indian foods, hand-entered and unverified
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-2 text-ink/80">ICMR–NIN 2020</td>
                  <td className="px-3 py-2 text-muted">Reference allowances for the targets</td>
                </tr>
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-xs leading-relaxed text-muted">
            USDA data is public domain and is copied into the app once, from fixed downloads whose
            checksums are recorded. Looking up a built-in food never calls USDA; live search is a
            separate request from Foods and needs your own USDA key in Settings. The hand-entered
            staples are marked <strong className="text-ink/80">Curated · unverified</strong> wherever
            they appear; they keep familiar Indian foods usable until a verified INDB/IFCT import
            replaces them. Cooking changes water content and nutrient retention, so a raw-food value
            is an estimate for a cooked dish. That is why every nutrient carries a status:
          </p>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-muted">
            <li>
              <Status className="bg-accent" /> <strong className="text-ink/80">Known</strong> — every
              contributing ingredient has a value for this nutrient.
            </li>
            <li>
              <Status className="bg-warn" />{" "}
              <strong className="text-ink/80">Estimated</strong> — some ingredients have it and some
              do not. The total is shown with its coverage (for example 3/5) and is never scaled up
              to pretend it is complete.
            </li>
            <li>
              <Status className="bg-ink/20" /> <strong className="text-ink/80">Unknown</strong> — no
              contributing ingredient has it. The UI says “unknown” and draws no bar. It never shows
              zero, because zero is a measurement.
            </li>
          </ul>
        </Section>

        <Section
          delay={0.25}
          title="What is stored, and where"
          lead="This build runs entirely in your browser. There is no account, no sync and no analytics."
        >
          <ul className="space-y-2 text-xs leading-relaxed text-muted">
            <li>
              <strong className="text-ink/80">Your profile, diary, plans, recipes and captured foods</strong>{" "}
              live in one SQLite file you choose. The app opens that file into memory and never
              uploads it; a downloaded copy is the whole backup.
            </li>
            <li>
              <strong className="text-ink/80">Reload recovery.</strong> The browser keeps a working
              copy of the open database so a reload can restore unsaved edits instead of starting
              over. It is a convenience inside this browser, not a second backup: clearing site data
              or closing the database removes it. The .sqlite file is still the copy you keep.
            </li>
            <li>
              <strong className="text-ink/80">The built-in starter pack</strong> — 166 USDA rows plus
              twenty hand-entered staples — ships with the app, not in your file. A diary entry
              refers to one of those foods; capturing a new food adds it to your file.
            </li>
            <li>
              <strong className="text-ink/80">Appearance</strong> (mode, accent, motion), the active
              person and AI/USDA keys are stored in this browser&apos;s local storage, not in the
              SQLite file. Clearing site data loses the keys and preferences, not your diary.
            </li>
            <li>
              <strong className="text-ink/80">Nothing leaves this browser until you ask it to.</strong>{" "}
              AI calls and live USDA lookups go directly from this browser to the provider using your
              own key. There is no NutriPlan server to proxy or store them. Barcode lookups query
              public food databases when you ask for them.
            </li>
          </ul>
        </Section>

        <Section
          id="release-notes"
          delay={0.3}
          title="Release history"
          lead="Every public build is a number. The running version is in the footer and in Settings, and the newest note opens once in a new browser."
        >
          <ol className="space-y-4">
            {RELEASES.map((release, index) => (
              <li
                key={release.version}
                className="border-t border-line pt-4 first:border-t-0 first:pt-0"
              >
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="font-ledger text-xs font-bold tracking-tight text-ink">
                    v{release.version}
                  </span>
                  <span className="text-[9px] uppercase tracking-[0.16em] text-faint">
                    {releaseDateLabel(release.date)}
                  </span>
                  {index === 0 && release.version === APP_VERSION ? (
                    <span className="rounded-full border border-accent/40 px-2 py-0.5 text-[9px] font-medium uppercase tracking-[0.12em] text-accent">
                      Current
                    </span>
                  ) : null}
                </div>
                <h3 className="mt-1.5 font-display text-xs font-semibold text-ink">
                  {release.title}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">{release.summary}</p>
                <ul className="mt-2 space-y-1.5">
                  {release.changes.map((change) => (
                    <li key={change} className="flex gap-2 text-[11px] leading-relaxed text-muted">
                      <span
                        aria-hidden="true"
                        className="mt-[0.42rem] h-1 w-1 shrink-0 rounded-full bg-accent/70"
                      />
                      <span>{change}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </Section>

        <Section delay={0.3} title="What this is not">
          <p className="text-xs leading-relaxed text-muted">
            The targets are reference values adjusted by an equation, not a prescription. The food
            data is a pinned public dataset plus unverified hand-entered staples, not a laboratory
            analysis. A plan is not a log of what you ate. If you have a medical condition, are pregnant, or are treating a diagnosed
            deficiency, use this alongside professional advice rather than instead of it.
          </p>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            The calculation contract is documented in{" "}
            <code className="rounded bg-ink/[0.06] px-1 py-0.5">docs/reference/NUTRITION.md</code>{" "}
            in the repository. Every number the UI shows traces back to it.
          </p>
        </Section>
      </div>
    </PageShell>
  );
}

function Section({
  id,
  title,
  lead,
  children,
  delay = 0,
}: {
  id?: string;
  title: string;
  lead?: string;
  children: React.ReactNode;
  delay?: number;
}) {
  return (
    <Rise delay={delay}>
      <section id={id} className="rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6">
        <h2 className="font-display text-sm font-semibold tracking-tight text-ink">{title}</h2>
        {lead && <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-muted">{lead}</p>}
        <div className="mt-4">{children}</div>
      </section>
    </Rise>
  );
}

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-t border-line pt-3 first:border-t-0 first:pt-0 sm:grid-cols-[9rem_1fr] sm:gap-4">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-faint">{term}</dt>
      <dd className="text-xs leading-relaxed text-muted">{children}</dd>
    </div>
  );
}

function Role({ label, items, body }: { label: string; items: string; body: string }) {
  return (
    <li className="rounded-xl border border-line bg-surface-2 px-3 py-2.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-accent">
          {label}
        </span>
        <span className="text-[10px] text-faint">{items}</span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted">{body}</p>
    </li>
  );
}

function Status({ className }: { className: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-2 w-2 translate-y-px rounded-full ${className}`}
    />
  );
}
