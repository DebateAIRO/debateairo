"use client";

import { useEffect, useState } from "react";
import type { ContractClient } from "@debateai/contract";
import { exhaustive } from "@debateai/kernel";
import { contractClient } from "@/lib/contractClient";
import { readBillingUsage, type BillingUsage } from "@/lib/billing/usage";
import { formatNumber, t, type MessageCatalog } from "@/lib/i18n/translate";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { RESET_TIME_MARK, ResetSentence } from "./ResetSentence";
import { commaParts } from "@/components/settings/SettingsFrame";

type PersonScope = "PERSON_DAY" | "PERSON_WEEK" | "PERSON_MONTH" | "PERSON_GRANT";
type UsageWindow = Readonly<{ scope: PersonScope; percent: number; resets_at: string }>;

const SCOPES: readonly PersonScope[] = Object.freeze(["PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH", "PERSON_GRANT"]);

function labelKey(scope: PersonScope): string {
  switch (scope) {
    case "PERSON_DAY": return "billing.usage.day";
    case "PERSON_WEEK": return "billing.usage.week";
    case "PERSON_MONTH": return "billing.usage.month";
    case "PERSON_GRANT": return "billing.usage.grant";
    default: return exhaustive(scope);
  }
}

function windowsOf(usage: BillingUsage | null): readonly UsageWindow[] {
  if (usage === null) return [];
  return SCOPES.flatMap((scope) => {
    const found = usage.windows.find((window) => window.scope === scope);
    return found === undefined ? [] : [Object.freeze({ scope, percent: found.percent, resets_at: found.resets_at })];
  });
}

/**
 * Paid-plans spec §1.2 and §2.10: the person's day, week and month as a percent
 * with the reset time under each. No dollar amount of credit is shown anywhere.
 * Past 100% is a running debate's finish leeway; the bar is then full.
 */
export function UsageBars({
  catalog,
  locale,
  client = contractClient,
  onPlan,
  onFunding,
  embedded = false
}: {
  catalog: MessageCatalog;
  locale: string;
  client?: Pick<ContractClient, "getBillingUsage">;
  /**
   * Paid plans (spec §2.3.4; ruling Q-8): the plan this read names, for a page
   * that shows it in place of its plan chooser (/new's `rememberPlan`, B10a).
   * Pass a stable callback.
   */
  onPlan?: (planId: BillingUsage["plan_id"]) => void;
  onFunding?: (funding: Readonly<{kind:"INTERNAL";expires_at:string}> | null) => void;
  /** Drawn inside the plan it measures (Settings' plan panel), not as a surface of its own. */
  embedded?: boolean;
}) {
  const [usage, setUsage] = useState<BillingUsage | null>(null);
  // Whether the reading has come back (with or without a usage to show): until then a still outline holds the place.
  const [read, setRead] = useState(false);
  const { catalog: chrome } = useChromeI18n();
  useEffect(() => {
    let active = true;
    void readBillingUsage(client).then((value) => {
      if (!active) return;
      setUsage(value);
      setRead(true);
      if (value !== null) onPlan?.(value.plan_id);
      onFunding?.(value !== null && "funding" in value ? value.funding : null);
    });
    return () => { active = false; };
  }, [client, onPlan, onFunding]);
  const windows = windowsOf(usage);
  const internal = usage !== null && "funding" in usage ? usage.funding : null;
  const month = windows.find((window) => window.scope === (internal === null ? "PERSON_MONTH" : "PERSON_GRANT"));
  if (!read) {
    // The outline of the usage block: a small heading and three meters, grey and still, and one "Loading…" read out.
    const outline = (
      <div className="stack g12 st-usage" data-usage-outline="">
        <p className="sr" role="status">{t(chrome, "v4.common.loading")}</p>
        <div className="stack g12" aria-hidden="true">
          <div className="sk" style={{ height: 14, width: 140 }} />
          <div className="grid3 st-uses">
            {SCOPES.slice(0, 3).map((scope) => (
              <div className="stack g8" key={scope}>
                <div className="sk" style={{ height: 16, width: "60%" }} />
                <div className="sk" style={{ height: 8, width: "100%" }} />
                <div className="sk" style={{ height: 12, width: "80%" }} />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
    return embedded ? outline : <section className="panel lg st-sec">{outline}</section>;
  }
  if (month === undefined) return null;
  const day = windows.find((window) => window.scope === "PERSON_DAY");
  const week = windows.find((window) => window.scope === "PERSON_WEEK");
  const pct = (window: UsageWindow): string => formatNumber(locale, window.percent);
  const line = internal !== null ? t(catalog,"billing.usage.internalLine",{dayPct:day === undefined ? "0" : pct(day),weekPct:week === undefined ? "0" : pct(week),grantPct:pct(month)}) : day !== undefined && week !== undefined
    ? t(catalog, "billing.usage.line", { dayPct: pct(day), weekPct: pct(week), monthPct: pct(month) })
    : t(catalog, "billing.usage.lineFree", { monthPct: pct(month) });
  const title = t(catalog, internal === null ? "billing.usage.title" : "billing.usage.internalTitle");
  // The design's usage (40-settings `usage`): a small heading, a sentence for a screen reader that reads the whole state
  // at once, then one meter per window with its name, its percent and its reset under the bar, three side by side.
  // The row's own name and percent, which the meter already says, are not read twice.
  const block = (
    <div className="stack g12 st-usage" id="usage" aria-labelledby="h-usage" data-usage-bars="">
      <h3 className="sm t2" id="h-usage">{title}</h3>
      <p className="sr">{commaParts(line)}</p>
      {internal === null ? null : <p className="sm mut"><ResetSentence text={t(catalog,"billing.usage.expires",{time:RESET_TIME_MARK})} at={internal.expires_at} locale={locale}/></p>}
      <div className={windows.length === 1 ? "grid3 st-uses one" : "grid3 st-uses"}>
        {windows.map((window) => (
          <div className="st-use" key={window.scope}>
            <p className="row between base nowrap">
              <span className="b" aria-hidden="true">{t(catalog, labelKey(window.scope))}</span>
              <span className="b num" aria-hidden="true">
                {formatNumber(locale, window.percent / 100, { style: "percent", maximumFractionDigits: 0 })}
              </span>
            </p>
            <div
              className="st-bar"
              role="meter"
              aria-label={t(catalog, labelKey(window.scope))}
              aria-valuemin={0}
              aria-valuemax={internal === null ? 110 : 100}
              aria-valuenow={window.percent}
            >
              <i style={{ width: `${Math.min(window.percent, 100)}%` }} />
            </div>
            <p className="sm mut">
              <ResetSentence
                text={t(catalog, window.scope === "PERSON_GRANT" ? "billing.usage.expires" : "billing.usage.resets", { time: RESET_TIME_MARK })}
                at={window.resets_at}
                locale={locale}
              />
            </p>
          </div>
        ))}
      </div>
    </div>
  );
  // In the plan's own panel on Settings the block stands alone; anywhere else it is a surface of its own.
  return embedded ? block : <section className="panel lg st-sec" aria-label={title}>{block}</section>;
}
