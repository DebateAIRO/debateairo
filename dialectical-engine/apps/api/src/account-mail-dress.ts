import { companyFacts, renderMailFrame } from "@debateai/mail-templates";
import type { AccountMailCompany, AccountMailFrame } from "./account-mail-template.mjs";

/**
 * What the account mail template is handed besides its copy: the one frame every mail is drawn in, and the company
 * facts it prints. The template file reads no package and no configuration of its own, so its callers pass these.
 */
export function accountMailDress(): Readonly<{ frame: AccountMailFrame; company: AccountMailCompany }> {
  const facts = companyFacts();
  return Object.freeze({
    frame: renderMailFrame,
    company: Object.freeze({
      brandName: facts.tradingName, merchantName: facts.legalName,
      merchantAddress: facts.registeredOffice, merchantEmail: facts.emailGeneral
    })
  });
}
