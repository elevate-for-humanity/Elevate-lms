import { createHash } from 'node:crypto';

/**
 * Operator Confidentiality and Non-Disclosure Agreement — v1.0.
 *
 * Drafted Dec 24, 2026 from the standard confidentiality-agreement form and
 * tailored to Elizabeth Greene's businesses, at her direction: Paul
 * McIntosh signs this NDA as part of receiving his operator dashboard, "for
 * the integrity of the business," so none of her information is leaked.
 * This module is the single source of truth for the agreement text: the
 * dashboard renders it from here, the signature record stores this version
 * and content hash, and the platform `agreements` row is seeded from the
 * same text. Owner-approved template — wording changes require a version
 * bump here, which re-arms the signature gate for the new version.
 */
export const OPERATOR_NDA_KEY = 'operator_nda';
export const OPERATOR_NDA_NAME = 'Operator Confidentiality and Non-Disclosure Agreement';
export const OPERATOR_NDA_VERSION = '1.0';

export const OPERATOR_NDA_TEXT = `CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT

This Confidentiality and Non-Disclosure Agreement (this "Agreement") is entered into by and between Paul McIntosh ("Recipient") and Elizabeth Greene, individually and on behalf of 2EXCLUSIVE LLC-S d/b/a Elevate for Humanity, together with its affiliated businesses, programs and entities, including the Prestige Elevation Hub and Prestige Elevation Coworking Space, Prestige Barber and Beauty, 2Exclusive Platinum Cleaning, Curvature Body Sculpting LLC, Supersonic Fast Cash, Selfish Inc. d/b/a Rise Forward Foundation, and Side Deal (collectively, "Elevate"), in connection with Recipient's role operating the Prestige Elevation Hub and related Elevate operations (the "Role").

1. DEFINITION OF CONFIDENTIAL INFORMATION. "Confidential Information" means all non-public information Recipient receives, accesses, or learns through the Role, in any form, including: (a) business financial information, revenue, pricing, margins and banking or payment information; (b) student, applicant, client and customer records and personal information of any kind; (c) program holder, partner, host shop and vendor terms, including compensation and pay structures; (d) credentials, passwords, access keys and platform internals, systems and source materials; (e) client, partner, student and supplier lists and contact information; (f) business plans, strategies, contracts, negotiations and unreleased initiatives; and (g) any other information that is marked confidential or that, given its nature or the circumstances of its disclosure, reasonably should be understood to be confidential.

2. OBLIGATIONS. Recipient agrees to: (a) hold all Confidential Information in strict confidence and not disclose it to any person outside Elevate except as required to perform the Role and authorized by Elizabeth Greene; (b) use Confidential Information solely to perform the Role, and for no personal or third-party benefit; (c) safeguard Confidential Information with at least the same care Recipient uses for Recipient's own confidential information, and no less than reasonable care; (d) access only the systems and records the Role requires; and (e) promptly notify Elizabeth Greene of any unauthorized use, disclosure, or loss of Confidential Information that comes to Recipient's attention.

3. EXCLUSIONS. This Agreement does not apply to information that: (a) is or becomes publicly available without Recipient's fault; (b) was already known to Recipient without a duty of confidence before disclosure; (c) is independently developed by Recipient without use of Confidential Information; or (d) is received from a third party who, to Recipient's knowledge, had no duty of confidence to Elevate.

4. LEGALLY COMPELLED DISCLOSURE. If Recipient is required by law, subpoena, or court or agency order to disclose Confidential Information, Recipient will, where lawful, promptly notify Elizabeth Greene before disclosing, cooperate with Elevate's efforts to protect the information, and disclose only the portion legally required.

5. RETURN OF MATERIALS. Upon Elevate's request, and automatically when the Role ends for any reason, Recipient will promptly return or, at Elevate's direction, securely delete all Confidential Information and materials in Recipient's possession or control, in any form, and will retain no copies.

6. TERM. This Agreement takes effect when signed and covers all Confidential Information received before or after signing. The obligations in this Agreement continue during the Role and for three (3) years after the Role ends; obligations covering student and applicant personal records and credentials or access keys continue for so long as that information remains non-public.

7. NO RIGHTS GRANTED. Nothing in this Agreement grants Recipient any right, title, interest, or license in any Confidential Information, business, or property of Elevate or Elizabeth Greene. Nothing in this Agreement creates an employment contract or changes the nature of the Role.

8. REMEDIES. Recipient acknowledges that a breach of this Agreement may cause irreparable harm for which money damages may be inadequate, and that Elevate and Elizabeth Greene are entitled to seek injunctive relief in addition to any other remedies available at law or in equity.

9. GENERAL. This Agreement is governed by the laws of the State of Indiana. It is the entire agreement between the parties about Confidential Information in the Role and supersedes prior discussions on that subject. It may be amended only in a writing signed by both parties. If any provision is held unenforceable, the remaining provisions continue in full effect. The parties agree that an electronic or typed signature on this Agreement is binding to the same extent as a handwritten signature.

AGREED AND SIGNED:

Recipient: Paul McIntosh
Signature: ______________________________  Date: ______________

For Elevate: Elizabeth Greene, 2EXCLUSIVE LLC-S d/b/a Elevate for Humanity
Signature: ______________________________  Date: ______________
`;

export function operatorNdaSha256(): string {
  return createHash('sha256')
    .update(`${OPERATOR_NDA_KEY}:${OPERATOR_NDA_VERSION}:${OPERATOR_NDA_TEXT}`, 'utf8')
    .digest('hex');
}
