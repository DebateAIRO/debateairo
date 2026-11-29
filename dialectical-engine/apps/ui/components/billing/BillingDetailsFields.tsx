"use client";

import type { ReactNode } from "react";
import { I } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/** Spec 2026-10-05 §2.6.1: the cardholder fields NETOPIA needs on every payment (the checkout and the card page). */
export type BillingDetails = Readonly<{ firstName: string; lastName: string; phone: string; street: string; postalCode: string }>;

/**
 * The cardholder fields in the redesign's one column (45-plans.js, the checkout form; k.field): the label above, the
 * field, the error last. First and last name, the phone, the city (`cityField`, which the page owns), the street and
 * the postal code.
 */
export function BillingDetailsFields({
  catalog, idPrefix, values, onChange, postalOptional, errors, cityField
}: Readonly<{
  catalog: MessageCatalog;
  idPrefix: string;
  values: BillingDetails;
  onChange: (field: keyof BillingDetails, value: string) => void;
  /** `postcodeOptional(country)`: the field stays, labelled optional. */
  postalOptional: boolean;
  /** Each field's own error sentence, already translated; a field named here is marked invalid and points at it. */
  errors?: Readonly<Partial<Record<keyof BillingDetails, string | undefined>>>;
  /** The page's own city field, drawn beside the phone. */
  cityField?: ReactNode;
}>) {
  const field = (name: keyof BillingDetails, labelKey: string, autoComplete: string, type = "text", required = true) => {
    const error = errors?.[name];
    const errorId = `${idPrefix}-${name}-error`;
    return (
      <div className={error ? "field bad" : "field"}>
        <label className="label" htmlFor={`${idPrefix}-${name}`}>{t(catalog, labelKey)}</label>
        <input className="input" id={`${idPrefix}-${name}`} type={type} value={values[name]} autoComplete={autoComplete} required={required}
          aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
          onChange={(event) => onChange(name, event.target.value)} />
        {error ? <p id={errorId} className="err"><I.warn /><span>{error}</span></p> : null}
      </div>
    );
  };
  return (
    <>
      {field("firstName", "billing.checkout.firstName", "given-name")}
      {field("lastName", "billing.checkout.lastName", "family-name")}
      {field("phone", "billing.checkout.phone", "tel", "tel")}
      {cityField}
      {field("street", "billing.checkout.street", "address-line1")}
      {field("postalCode", postalOptional ? "billing.checkout.postalCodeOptional" : "billing.checkout.postalCode",
        "postal-code", "text", !postalOptional)}
    </>
  );
}
