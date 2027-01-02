import type { CredentialBlueprint } from './types';

export const peerRecoverySpecialistBlueprint: CredentialBlueprint = {
  id: 'peer-recovery-specialist-in-v1',
  version: '1.1.0',
  credentialSlug: 'peer-recovery-specialist',
  credentialTitle: 'Indiana Peer Recovery Specialist',
  credentialCode: 'ICRC-PRS', // maps to credential_domains table
  socCode: '21-1093.00', // O*NET: Social and Human Service Assistants
  state: 'IN',
  programSlug: 'peer-recovery-specialist',
  trackVariants: ['standard'],
  status: 'active',
  credentialTarget: 'STATE_BOARD',
  minimumHours: 40,
  requiresFinalExam: true,
  skipLqs: true,
  expectedModuleCount: 6,
  expectedLessonCount: 37,
  generationRules: {
    minModules: 6,
    maxModules: 6,
    minLessonsPerModule: 5,
    maxLessonsPerModule: 6,
    requireCheckpointPerModule: true,
    requireFinalExam: true,
    passingScore: 80,
    allowedLessonTypes: ['lesson', 'checkpoint', 'exam'],
  },
  videoConfig: {
    videoGenerator: 'runway',
    template: 'elevate-slide',
    instructorName: 'Marcus Johnson',
    instructorTitle: 'Workforce Development Specialist',
    instructorImagePath: '/images/instructors/marcus-johnson.jpg',
    topBarColor: '#f97316',
    accentColor: '#3b82f6',
    backgroundColor: '#0f172a',
    ttsVoice: 'onyx',
    ttsSpeed: 0.85,
    slideCount: 5,
    segments: ['intro', 'concept', 'visual', 'application', 'wrapup'],
    generateDalleImage: true,
    dalleImageStyle: 'natural',
    width: 1920,
    height: 1080,
  },
  modules: [
    // MODULE 1
    {
      slug: 'prs-foundations',
      title: 'Foundations of Peer Recovery',
      orderIndex: 1,
      domainKey: 'foundations',
      minLessons: 5,
      maxLessons: 6,
      quizRequired: true,
      practicalRequired: false,
      isCritical: true,
      requiredLessonTypes: [{ lessonType: 'checkpoint', requiredCount: 1 }],
      competencies: [
        {
          competencyKey: 'recovery_principles',
          isCritical: true,
          minimumTouchpoints: 2,
          assessmentMethod: 'quiz',
        },
      ],
      lessons: [
        {
          slug: 'prs-foundations-lesson-1',
          title: 'What Is Peer Recovery Support?',
          order: 1,
          domainKey: 'foundations',
          objective:
            'Define peer recovery support and explain the role of a Peer Recovery Specialist.',
          durationMinutes: 60,
          content: `<p>Peer recovery support is a form of non-clinical assistance provided by individuals who have lived experience with substance use disorder, mental health challenges, or both. Unlike clinical treatment, peer support is rooted in shared experience, mutual respect, and the belief that recovery is possible for everyone.</p><p>A Peer Recovery Specialist (PRS) is a trained professional who uses their own recovery journey to support others. In Indiana, the PRS credential is recognized by the Family and Social Services Administration (FSSA) and is a growing part of the behavioral health workforce.</p><p>The four dimensions of recovery — health, home, purpose, and community — guide the work of every PRS. Your role is not to fix people, but to walk alongside them as they build a life in recovery.</p><p>Key functions of a PRS include: providing emotional support, connecting individuals to community resources, assisting with goal-setting, and modeling recovery. You are a bridge between the person in recovery and the systems designed to help them.</p><p>Recovery looks different for everyone. Some people pursue abstinence; others use medication-assisted treatment. Your role is to support the individual's chosen path without judgment. This person-centered approach is the foundation of effective peer support.</p>`,
        },
        {
          slug: 'prs-foundations-lesson-2',
          title: 'The History and Science of Recovery',
          order: 2,
          domainKey: 'foundations',
          objective:
            'Describe the historical development of the recovery movement and the science behind addiction.',
          durationMinutes: 60,
          content: `<p>Understanding the history of the recovery movement helps you appreciate why peer support exists and why it matters. For much of the 20th century, addiction was viewed as a moral failing rather than a health condition. People were punished, institutionalized, or simply abandoned.</p><p>The modern recovery movement began with mutual aid groups like Alcoholics Anonymous in the 1930s and expanded through the consumer/survivor movement of the 1970s and 80s. SAMHSA's National Recovery Initiative, launched in 2003, formally recognized peer support as an evidence-based practice.</p><p>Science now confirms that addiction is a chronic brain disorder influenced by genetics, environment, and development. The brain's reward system is altered by substance use, making cravings powerful and relapse common. This is not weakness — it is biology.</p><p>Recovery is defined by SAMHSA as a process of change through which individuals improve their health and wellness, live self-directed lives, and strive to reach their full potential. This definition is broad by design — it includes people at all stages and using all pathways.</p><p>As a PRS, you carry this history with you. You are part of a movement that has fought for decades to humanize addiction and expand access to support. Your work continues that legacy.</p>`,
        },
        {
          slug: 'prs-foundations-lesson-3',
          title: 'Recovery Pathways and Person-Centered Care',
          order: 3,
          domainKey: 'foundations',
          objective:
            'Identify multiple pathways to recovery and apply person-centered principles in peer support.',
          durationMinutes: 60,
          content: `<p>There is no single road to recovery. Research and lived experience both confirm that people recover through many different pathways — and often through a combination of them. As a PRS, your job is to support the individual's chosen path, not to prescribe one.</p><p>Common recovery pathways include: mutual aid (AA, NA, SMART Recovery, Celebrate Recovery), medication-assisted treatment (MAT) with buprenorphine or methadone, faith-based recovery, therapeutic communities, and natural recovery without formal treatment. Each is valid.</p><p>Person-centered care means the individual drives their own recovery plan. You ask, you listen, you reflect — you do not direct. Questions like "What matters most to you right now?" and "What does a good day look like for you?" open space for the person to define their own goals.</p><p>Motivational interviewing (MI) principles align closely with person-centered peer support. Express empathy, develop discrepancy, roll with resistance, and support self-efficacy. You are not the expert on someone else's life — they are.</p><p>Confidentiality is essential to person-centered care. When people trust that their information is protected, they are more likely to be honest and engaged. Always explain confidentiality limits at the start of your relationship.</p><p><strong>Harm reduction and HIV awareness.</strong> Some pathways reduce harm before — or without — abstinence, and supporting them is person-centered care, not enabling. Harm reduction includes sterile syringe service programs, naloxone (Narcan) distribution and training, fentanyl test strips where lawful, and HIV and hepatitis C testing referrals. People who inject drugs face elevated risk of HIV and hepatitis C; as a PRS you should know your local testing sites, offer referrals without judgment, and never share or handle another person's injection equipment. Carrying naloxone and knowing how to use it saves lives — many Indiana pharmacies dispense it under a statewide standing order, and community organizations distribute it free. A participant does not have to earn your respect by choosing abstinence first.</p>`,
        },
        {
          slug: 'prs-foundations-lesson-4',
          title: 'Wellness and the Eight Dimensions',
          order: 4,
          domainKey: 'foundations',
          objective:
            "Apply SAMHSA's eight dimensions of wellness to support holistic recovery planning.",
          durationMinutes: 60,
          content: `<p>SAMHSA's eight dimensions of wellness provide a holistic framework for recovery support. They are: emotional, environmental, financial, intellectual, occupational, physical, social, and spiritual wellness. A PRS uses this framework to help individuals identify strengths and gaps across all areas of life.</p><p>Emotional wellness involves the ability to cope with life's challenges and build positive relationships. Many people in recovery have experienced trauma that affects emotional regulation. Your role is to provide a safe, non-judgmental space for emotional expression.</p><p>Financial and occupational wellness are often overlooked in recovery planning. Stable income and meaningful work are powerful protective factors. Connecting individuals to workforce development programs, job training, and benefits navigation is a core PRS function.</p><p>Social wellness — having supportive relationships and community connections — is one of the strongest predictors of sustained recovery. Isolation is a major relapse risk. Help individuals identify and build their recovery community.</p><p>Spiritual wellness does not require religious belief. It refers to a sense of purpose, meaning, and connection to something larger than oneself. For many people in recovery, spirituality is a central pillar. Respect each person's spiritual framework without imposing your own.</p><p>Use the eight dimensions as a conversation tool, not a checklist. Ask open-ended questions about each area and let the individual identify where they want to focus their energy.</p>`,
        },
        {
          slug: 'prs-foundations-lesson-5',
          title: "The PRS Role in Indiana's Behavioral Health System",
          order: 5,
          domainKey: 'foundations',
          objective:
            "Describe the PRS role within Indiana's behavioral health system and key partner agencies.",
          durationMinutes: 60,
          content: `<p>Indiana's behavioral health system includes a network of providers, state agencies, and community organizations working together to support individuals in recovery. As a PRS, you are a vital connector within this system.</p><p>The Indiana Division of Mental Health and Addiction (DMHA) oversees behavioral health services and sets standards for peer support. The Family and Social Services Administration (FSSA) administers Medicaid, which now reimburses peer recovery services in Indiana — making your work billable and sustainable.</p><p>Key partners you will work with include: Certified Community Behavioral Health Clinics (CCBHCs), Recovery Community Organizations (RCOs), community mental health centers, hospital discharge planners, drug courts, and re-entry programs. Understanding each partner's role helps you make effective referrals.</p><p>Indiana's current DMHA pathway — the Certified Peer Support Professional (CPSP) — requires a 48-hour training and a proctored exam, with continuing education to renew; the next section lays out both Indiana pathways in full. Maintaining your credential means staying current with best practices and ethical standards.</p><p>Professional conduct is non-negotiable. You represent not only yourself but the entire peer support profession. Arrive on time, maintain appropriate boundaries, document your work accurately, and communicate professionally with all partners. Your credibility is your most valuable asset.</p><p><strong>Indiana's current credential pathways — know them exactly.</strong> Indiana consolidated its older peer credentials (including the former CHW/CRS) into the <strong>Certified Peer Support Professional (CPSP)</strong>, administered by DMHA. The CPSP pathway requires that you be at least 18, hold a high school diploma or equivalent, have lived experience of recovery (or be a qualifying family member), complete a 48-hour DMHA-approved training, pass a proctored exam, and maintain the credential with 40 hours of continuing education every two years, including annual ethics training. The alternative is ICAADA's pathway: the <strong>CPRC-A</strong> (associate), built on recovery support fundamentals plus a dedicated ethics course and the IC&amp;RC Peer Recovery exam, followed within two years by the full <strong>CPRC</strong>, which adds HIV/AIDS and domain-specific training plus 500 hours of peer work experience with 25 hours of supervision. The ICAADA credentials transfer to other IC&amp;RC states; the CPSP is Indiana's own. Either way, credentialing bodies — not employers and not training programs — issue the credential, and requirements change: verify the current standards with DMHA or ICAADA before you apply.</p>`,
        },
        {
          slug: 'prs-foundations-checkpoint',
          title: 'Foundations of Peer Recovery — Knowledge Check',
          order: 6,
          domainKey: 'foundations',
          objective:
            'Demonstrate understanding of peer recovery foundations, history, and the PRS role.',
          durationMinutes: 30,
          passingScore: 80,
          content: `<p><strong>Module 1 Knowledge Check — Foundations of Peer Recovery.</strong> Before you continue, confirm the foundations everything else in this course stands on. Peer recovery support is non-clinical assistance provided by a person with lived experience of a substance use or mental health condition. Your authority in this role comes from that experience, used intentionally and professionally — never from clinical training you do not have.</p><p>Review the essentials: SAMHSA defines recovery as a process of change through which individuals improve their health and wellness, live a self-directed life, and strive to reach their full potential. Recovery is organized around four dimensions — health, home, purpose, and community — and supported across eight dimensions of wellness: emotional, environmental, financial, intellectual, occupational, physical, social, and spiritual. There are many pathways to recovery, including clinical treatment, mutual aid, faith-based, and medication-supported pathways, and the person you serve chooses their own.</p><p>In Indiana, peer credentialing runs through the Division of Mental Health and Addiction (DMHA) under FSSA — today through the Certified Peer Support Professional (CPSP) pathway — with ICAADA's CPRC-A and CPRC as the IC&amp;RC-reciprocal alternative. Answer each question from the module material. You must score at least 80 percent to proceed; if you fall short, review the lessons and retake the check.</p>`,
          quizQuestions: [
            {
              id: 'prs-f-q1',
              question:
                'Which of the following best describes the role of a Peer Recovery Specialist?',
              options: [
                'Providing clinical therapy and diagnosis',
                'Using lived experience to support others in recovery',
                'Prescribing medication-assisted treatment',
                'Managing inpatient treatment programs',
              ],
              correctAnswer: 1,
              explanation:
                'A PRS uses their own lived experience with recovery to support others — this is what distinguishes peer support from clinical treatment.',
            },
            {
              id: 'prs-f-q2',
              question: 'SAMHSA defines recovery as:',
              options: [
                'Complete abstinence from all substances',
                'A process of change through which individuals improve health, live self-directed lives, and reach their full potential',
                'Completion of a 28-day inpatient program',
                'Attendance at 90 AA meetings in 90 days',
              ],
              correctAnswer: 1,
              explanation:
                "SAMHSA's definition is broad and inclusive — it does not require abstinence and recognizes multiple pathways.",
            },
            {
              id: 'prs-f-q3',
              question:
                "Which of the following is NOT one of SAMHSA's eight dimensions of wellness?",
              options: ['Financial', 'Occupational', 'Political', 'Spiritual'],
              correctAnswer: 2,
              explanation:
                'The eight dimensions are emotional, environmental, financial, intellectual, occupational, physical, social, and spiritual. Political is not included.',
            },
            {
              id: 'prs-f-q4',
              question: 'Person-centered care means:',
              options: [
                'The PRS sets goals for the individual',
                'The individual drives their own recovery plan',
                'The treatment team decides the best pathway',
                'Recovery must follow a clinical protocol',
              ],
              correctAnswer: 1,
              explanation:
                "Person-centered care places the individual in the driver's seat — the PRS supports, not directs.",
            },
            {
              id: 'prs-f-q5',
              question:
                'In Indiana, which agency oversees behavioral health services and PRS credentialing standards?',
              options: [
                'Department of Education',
                'Division of Mental Health and Addiction (DMHA)',
                'Department of Labor',
                'Bureau of Motor Vehicles',
              ],
              correctAnswer: 1,
              explanation:
                'DMHA under FSSA oversees behavioral health services and sets standards for peer support in Indiana.',
            },
          ],
        },
      ],
    },
    // MODULE 2
    {
      slug: 'prs-ethics',
      title: 'Ethics, Boundaries, and Professional Conduct',
      orderIndex: 2,
      domainKey: 'ethics',
      minLessons: 5,
      maxLessons: 6,
      quizRequired: true,
      practicalRequired: false,
      isCritical: true,
      requiredLessonTypes: [{ lessonType: 'checkpoint', requiredCount: 1 }],
      competencies: [
        {
          competencyKey: 'professional_ethics',
          isCritical: true,
          minimumTouchpoints: 2,
          assessmentMethod: 'quiz',
        },
      ],
      lessons: [
        {
          slug: 'prs-ethics-lesson-1',
          title: 'The Code of Ethics for Peer Recovery Specialists',
          order: 1,
          domainKey: 'ethics',
          objective:
            'Identify the core ethical principles governing peer recovery support practice.',
          durationMinutes: 60,
          content: `<p>Ethics are the foundation of professional peer support. Without a clear ethical framework, the trust that makes peer support effective cannot exist. Indiana's PRS credential requires adherence to a code of ethics that protects both the people you serve and the integrity of the profession.</p><p>The core ethical principles for PRS practice include: respect for autonomy, non-maleficence (do no harm), beneficence (act in the person's best interest), justice (fair and equitable treatment), and fidelity (honesty and keeping commitments). These principles guide every interaction.</p><p>Respect for autonomy means honoring the individual's right to make their own decisions — even decisions you disagree with. Your role is to provide information and support, not to control outcomes. When someone chooses a path you would not choose, your job is to remain present and supportive.</p><p>Non-maleficence requires you to be aware of how your actions, words, and even your presence can cause harm. Sharing too much of your own story, giving unsolicited advice, or creating dependency are all forms of harm that well-meaning peers can cause.</p><p>Fidelity — keeping your word — is especially important in peer support. Many people you work with have experienced broken promises and betrayal. When you say you will do something, do it. When you cannot, communicate honestly and promptly.</p>`,
        },
        {
          slug: 'prs-ethics-lesson-2',
          title: 'Professional Boundaries in Peer Support',
          order: 2,
          domainKey: 'ethics',
          objective:
            'Define professional boundaries and identify boundary violations in peer support relationships.',
          durationMinutes: 60,
          content: `<p>Boundaries are the limits that define a healthy professional relationship. In peer support, boundaries can be especially challenging because the relationship is built on shared experience and genuine human connection. The line between peer and friend can blur — and when it does, harm often follows.</p><p>Professional boundaries include: maintaining appropriate physical space, avoiding dual relationships (being both a peer supporter and a personal friend), not sharing personal contact information, not accepting gifts, and not meeting outside of professional settings without supervisor approval.</p><p>Dual relationships are one of the most common boundary challenges in peer support. If you are supporting someone who is also your neighbor, family member, or former romantic partner, the relationship is compromised. Disclose the conflict to your supervisor and, if necessary, refer the person to another PRS.</p><p>Self-disclosure — sharing your own recovery story — is a powerful tool in peer support. But it must be intentional and purposeful. Ask yourself: "Am I sharing this to help them, or to help myself?" Over-disclosure shifts the focus from the person you are supporting to yourself.</p><p>When a boundary is crossed — by you or by the person you are supporting — address it directly, calmly, and without shame. Document the incident and consult your supervisor. Boundaries are not walls; they are the structure that keeps the relationship safe and effective.</p>`,
        },
        {
          slug: 'prs-ethics-lesson-3',
          title: 'Confidentiality and HIPAA in Peer Support',
          order: 3,
          domainKey: 'ethics',
          objective: 'Apply confidentiality rules and HIPAA requirements to peer support practice.',
          durationMinutes: 60,
          content: `<p>Confidentiality is both an ethical obligation and a legal requirement. People share deeply personal information with their peer supporters — information about their substance use, mental health, family situations, and legal history. Protecting that information is non-negotiable.</p><p>HIPAA (Health Insurance Portability and Accountability Act) applies to peer support services delivered within covered healthcare entities. It restricts the sharing of Protected Health Information (PHI) without written consent. Even confirming that someone is receiving services is a HIPAA violation without consent.</p><p>42 CFR Part 2 provides additional protections for substance use disorder treatment records. These records cannot be shared — even with other healthcare providers — without specific written consent. This is stricter than standard HIPAA and applies to most peer support settings.</p><p>There are limits to confidentiality that you must disclose at the start of every peer support relationship. You are required to break confidentiality when: the person discloses intent to harm themselves or others, there is suspected abuse or neglect of a child or vulnerable adult, or a court order requires disclosure.</p><p>When you must break confidentiality, do so with care. Inform the person before you make the report when it is safe to do so. Document your decision and the steps you took. Consult your supervisor whenever you are uncertain. Confidentiality is the cornerstone of trust — protect it fiercely.</p>`,
        },
        {
          slug: 'prs-ethics-lesson-4',
          title: 'Mandatory Reporting and Duty to Warn',
          order: 4,
          domainKey: 'ethics',
          objective:
            'Identify mandatory reporting obligations and apply duty-to-warn principles correctly.',
          durationMinutes: 60,
          content: `<p>As a PRS, you are a mandated reporter in Indiana. This means you are legally required to report suspected abuse or neglect of children and vulnerable adults to the appropriate authorities. Failure to report is a criminal offense.</p><p>Child abuse and neglect must be reported to the Indiana Department of Child Services (DCS) at 1-800-800-5556. You do not need proof — reasonable suspicion is sufficient. The report triggers an investigation; you are not the investigator. Document your report and the response.</p><p>Duty to warn applies when a person makes a credible, specific threat to harm an identifiable third party. In Indiana, mental health professionals have a duty to warn the potential victim and notify law enforcement. While PRS are not licensed clinicians, you must immediately notify your supervisor and follow your organization's protocol.</p><p>Suicide risk requires immediate action. If someone expresses suicidal ideation with a plan and means, do not leave them alone. Call 988 (Suicide and Crisis Lifeline) or 911. Follow your organization's crisis protocol. Document everything.</p><p>These situations are stressful and emotionally demanding. After a mandatory report or crisis intervention, debrief with your supervisor. Secondary trauma is real — peer supporters who witness crisis regularly need their own support systems. Professional conduct includes taking care of yourself so you can continue to take care of others.</p>`,
        },
        {
          slug: 'prs-ethics-lesson-5',
          title: 'Professional Conduct and Workplace Standards',
          order: 5,
          domainKey: 'ethics',
          objective: 'Demonstrate professional conduct standards expected of a credentialed PRS.',
          durationMinutes: 60,
          content: `<p>Professional conduct is how you show up — in your appearance, your communication, your reliability, and your attitude. As a PRS, you represent the peer support profession every time you interact with a person in recovery, a colleague, or a community partner.</p><p>Punctuality and reliability are foundational. When you are late or cancel without notice, you send a message that the person's time and recovery are not important. Build systems that help you stay organized — calendars, reminders, and clear communication with supervisors when challenges arise.</p><p>Professional communication includes written and verbal skills. Emails and documentation should be clear, concise, and free of jargon. In person, use active listening — make eye contact, reflect back what you hear, and avoid interrupting. Your words carry weight; choose them carefully.</p><p>Social media conduct is part of professional standards. Do not connect with people you support on personal social media accounts. Do not post about your work in ways that could identify individuals. Your online presence reflects on your employer and the profession.</p><p>Continuing education is a professional obligation, not an option. The field of peer recovery support is evolving rapidly. Stay current with best practices, attend trainings, and seek supervision regularly. A PRS who stops learning stops growing — and the people you serve deserve your best.</p>`,
        },
        {
          slug: 'prs-ethics-checkpoint',
          title: 'Ethics, Boundaries, and Professional Conduct — Knowledge Check',
          order: 6,
          domainKey: 'ethics',
          objective:
            'Demonstrate understanding of ethics, boundaries, confidentiality, and professional conduct.',
          durationMinutes: 30,
          passingScore: 80,
          content: `<p><strong>Module 2 Knowledge Check — Ethics, Boundaries, and Professional Conduct.</strong> Ethics is not a chapter in this course; it is the license to do this work. The code of ethics exists to protect the people you serve, whose trust is the entire basis of peer support. Your scope of practice covers non-clinical peer support only — the moment a task becomes diagnosis, treatment, or therapy, it belongs to a clinician.</p><p>Review the essentials: boundaries keep the relationship safe and focused on the participant; a boundary crossing may be harmless, but a boundary violation harms or exploits and is never acceptable. Confidentiality is protected by HIPAA and, more strictly for substance use records, by 42 CFR Part 2 — you may not even confirm that someone receives services without consent. The limits of confidentiality are danger to self or others, suspected abuse or neglect of a child or endangered adult, and court order. In Indiana, suspected child abuse or neglect is reported to the Child Abuse/Neglect Hotline at 1-800-800-5556.</p><p>Self-disclosure is a tool, not a habit: share your story briefly, purposefully, and only for the participant's benefit. When an ethical question has no clear answer, consult your supervisor, document your decision, and act in the participant's interest. You must score at least 80 percent to proceed; review the lessons and retake the check if you fall short.</p>`,
          quizQuestions: [
            {
              id: 'prs-e-q1',
              question:
                'A person you support tells you they are planning to hurt a specific person. What is your first action?',
              options: [
                'Keep it confidential — they trusted you',
                'Immediately notify your supervisor and follow crisis protocol',
                'Ask them to promise they will not follow through',
                'Wait to see if they bring it up again',
              ],
              correctAnswer: 1,
              explanation:
                "Duty to warn requires immediate action. Notify your supervisor and follow your organization's protocol — this is not a situation where confidentiality applies.",
            },
            {
              id: 'prs-e-q2',
              question:
                'Which federal law provides the strictest protections for substance use disorder treatment records?',
              options: ['HIPAA', '42 CFR Part 2', 'ADA', 'FERPA'],
              correctAnswer: 1,
              explanation:
                '42 CFR Part 2 provides protections specifically for SUD records that are stricter than standard HIPAA — records cannot be shared without specific written consent.',
            },
            {
              id: 'prs-e-q3',
              question: 'Self-disclosure in peer support should be:',
              options: [
                'Avoided entirely to maintain professionalism',
                'Intentional and purposeful — shared to benefit the person you support',
                'As detailed as possible to build connection',
                'Limited to your worst moments in addiction',
              ],
              correctAnswer: 1,
              explanation:
                'Self-disclosure is a tool, not a default. Always ask: "Am I sharing this to help them?" If the answer is no, don\'t share it.',
            },
            {
              id: 'prs-e-q4',
              question: 'In Indiana, suspected child abuse must be reported to:',
              options: [
                'Local police only',
                'Your supervisor only',
                'Indiana Department of Child Services at 1-800-800-5556',
                "The child's school",
              ],
              correctAnswer: 2,
              explanation:
                'Indiana DCS is the mandatory reporting agency for child abuse and neglect. You do not need proof — reasonable suspicion is sufficient.',
            },
            {
              id: 'prs-e-q5',
              question: 'A dual relationship in peer support occurs when:',
              options: [
                'You support two people at the same time',
                'You have both a professional and personal relationship with someone you support',
                'You work for two different organizations',
                'You support someone with both mental health and substance use challenges',
              ],
              correctAnswer: 1,
              explanation:
                'Dual relationships compromise the professional relationship. Disclose to your supervisor and refer if necessary.',
            },
          ],
        },
      ],
    },
    // MODULE 3
    {
      slug: 'prs-advocacy',
      title: 'Advocacy and Person-Centered Support',
      orderIndex: 3,
      domainKey: 'advocacy',
      minLessons: 5,
      maxLessons: 6,
      quizRequired: true,
      practicalRequired: false,
      isCritical: false,
      requiredLessonTypes: [{ lessonType: 'checkpoint', requiredCount: 1 }],
      competencies: [
        {
          competencyKey: 'advocacy_skills',
          isCritical: false,
          minimumTouchpoints: 1,
          assessmentMethod: 'quiz',
        },
      ],
      lessons: [
        {
          slug: 'prs-advocacy-lesson-1',
          title: 'What Is Advocacy in Peer Recovery?',
          order: 1,
          domainKey: 'advocacy',
          objective:
            'Define advocacy in the context of peer recovery and identify its core functions.',
          durationMinutes: 60,
          content: `<p>Advocacy is one of the most powerful tools in a PRS's toolkit. At its core, advocacy means speaking up for and alongside the people you support — helping them navigate systems, access resources, and assert their rights. Advocacy is not doing things for people; it is empowering them to do things for themselves.</p><p>There are three levels of advocacy in peer support: individual advocacy (helping one person navigate a specific system), organizational advocacy (working within agencies to improve policies and practices), and systemic advocacy (working to change laws, regulations, and social norms that affect people in recovery).</p><p>Individual advocacy is where most PRS work happens. This might look like accompanying someone to a benefits appointment, helping them prepare questions for their doctor, or supporting them in communicating their needs to a housing provider. Your presence signals that they are not alone.</p><p>Effective advocacy requires knowledge of the systems you are navigating. Learn the eligibility requirements for Medicaid, SNAP, housing assistance, and workforce programs in Indiana. Know the appeals process when benefits are denied. This knowledge is power — and you share it freely.</p><p>Advocacy also means challenging stigma. When you hear language that dehumanizes people in recovery — in a waiting room, a workplace, or a community meeting — you have an opportunity to educate and redirect. You do not have to be confrontational; a calm, factual response is often more effective than anger.</p><p><strong>Mentoring and education: teaching what recovery taught you.</strong> Advocacy is one of the four IC&amp;RC peer recovery domains; mentoring and education is another, and the two meet in how you share your story. Mentoring is a sustained relationship in which you model recovery in daily life — showing up, following through, and letting a participant watch how a person in recovery handles a hard week. Education is more deliberate: teaching a skill the person has asked to learn, such as preparing for a job interview, using public transportation to reach a meeting, or talking with a landlord. Your recovery story is your main teaching tool, and it is governed by three rules. Keep it brief and purposeful — two or three minutes, aimed at the listener's situation, not your whole history. Share the parts that serve the listener, including what helped, and skip graphic detail about use. And end by returning the focus to the participant: their story is the one being written now. If sharing a part of your story would burden the participant or serve your own need to be heard, that part belongs in your own support network, not in the session.</p>`,
        },
        {
          slug: 'prs-advocacy-lesson-2',
          title: 'Motivational Interviewing Fundamentals',
          order: 2,
          domainKey: 'advocacy',
          objective:
            'Apply the four core principles of motivational interviewing in peer support conversations.',
          durationMinutes: 60,
          content: `<p>Motivational Interviewing (MI) is an evidence-based communication style that helps people explore and resolve ambivalence about change. It was developed by William Miller and Stephen Rollnick and is now widely used in peer support, counseling, and healthcare settings.</p><p>The four core principles of MI are: Express Empathy, Develop Discrepancy, Roll with Resistance, and Support Self-Efficacy. Together, these principles create a conversation style that is collaborative, non-judgmental, and focused on the person's own motivation for change.</p><p>Expressing empathy means reflecting back what you hear without judgment. "It sounds like you're feeling stuck between wanting to use and wanting to stay clean" is empathy. "You just need to try harder" is not. Empathy builds the alliance that makes change possible.</p><p>Developing discrepancy means helping the person see the gap between where they are and where they want to be. "You said you want to be present for your kids — how does your current situation affect that?" This question invites reflection without confrontation.</p><p>Rolling with resistance means not arguing when someone pushes back. Resistance is information — it tells you the person is not ready, or that your approach needs to shift. Reflect the resistance: "It sounds like you're not sure this is the right time." Then listen.</p><p>Supporting self-efficacy means affirming the person's ability to change. "You've gotten through hard things before — what helped you then?" reminds them of their own strength. People change when they believe they can.</p>`,
        },
        {
          slug: 'prs-advocacy-lesson-3',
          title: 'Goal Setting and Recovery Planning',
          order: 3,
          domainKey: 'advocacy',
          objective:
            'Facilitate collaborative goal-setting using SMART goals and recovery planning tools.',
          durationMinutes: 60,
          content: `<p>Recovery planning is a collaborative process that helps individuals identify their goals, strengths, and the steps needed to move forward. As a PRS, you facilitate this process — you do not create the plan for the person. The plan belongs to them.</p><p>SMART goals are Specific, Measurable, Achievable, Relevant, and Time-bound. Vague goals like "get my life together" are hard to act on. A SMART goal sounds like: "I will attend three NA meetings this week and call my sponsor after each one." This is specific, measurable, and time-bound.</p><p>Start with strengths. Before identifying challenges, ask the person to name what is already working in their life. Strengths-based planning builds confidence and provides a foundation for addressing harder areas. "What are you most proud of in your recovery so far?" is a powerful opening question.</p><p>Recovery plans should address multiple dimensions of wellness — not just sobriety. Housing stability, employment, relationships, and health all affect recovery outcomes. A plan that only addresses substance use misses the full picture of a person's life.</p><p>Review and revise the plan regularly. Recovery is not linear — goals change, circumstances shift, and setbacks happen. A good recovery plan is a living document, not a one-time exercise. Celebrate progress, acknowledge setbacks without shame, and adjust the plan as needed.</p>`,
        },
        {
          slug: 'prs-advocacy-lesson-4',
          title: 'Connecting People to Community Resources',
          order: 4,
          domainKey: 'advocacy',
          objective: 'Identify key community resources in Indiana and make effective referrals.',
          durationMinutes: 60,
          content: `<p>One of the most practical skills a PRS can have is knowing what resources exist in their community and how to connect people to them. A warm referral — where you personally introduce the person to the resource — is far more effective than handing someone a phone number.</p><p>Key resource categories include: housing (emergency shelters, transitional housing, Section 8), food assistance (SNAP, food pantries, community meals), healthcare (Medicaid enrollment, FQHCs, mental health centers), legal aid, transportation, childcare, and workforce development.</p><p>In Indiana, 211 is the primary resource navigation line. Calling 211 connects individuals to a trained specialist who can identify local resources for housing, food, utilities, and more. Familiarize yourself with 211 and encourage the people you support to use it.</p><p>Recovery Community Organizations (RCOs) are peer-run organizations that provide recovery support services, social activities, and community connection. Indiana has several RCOs — know the ones in your area and build relationships with their staff.</p><p>When making referrals, follow up. A referral is not complete when you give someone a phone number — it is complete when they have successfully connected with the resource. Check in after the appointment. If barriers arose, problem-solve together. Persistence is part of advocacy.</p>`,
        },
        {
          slug: 'prs-advocacy-lesson-5',
          title: 'Supporting Families and Natural Supports',
          order: 5,
          domainKey: 'advocacy',
          objective:
            'Engage family members and natural supports in the recovery process appropriately.',
          durationMinutes: 60,
          content: `<p>Recovery does not happen in isolation. Family members, friends, faith communities, and neighbors — what we call natural supports — play a critical role in sustaining recovery. As a PRS, part of your work is helping individuals identify, strengthen, and sometimes repair these relationships.</p><p>Family members of people in recovery often carry their own wounds — fear, grief, anger, and exhaustion. They may have enabled harmful behaviors or cut off contact entirely. Neither extreme is helpful. Your role is to support the individual in recovery while acknowledging the complexity of family dynamics.</p><p>Al-Anon, Nar-Anon, and SMART Recovery Family & Friends are mutual aid groups specifically for family members. Connecting families to these resources helps them develop their own support systems and reduces the burden on the person in recovery.</p><p>Boundaries apply in family relationships too. Help the individual in recovery identify what healthy family involvement looks like for them. Some people need to limit contact with family members who are actively using. Others need to rebuild trust slowly. The individual decides — not the family, and not you.</p><p>Cultural context matters enormously in family work. In many cultures, family involvement in health decisions is expected and valued. In others, privacy is paramount. Ask about cultural norms before making assumptions. Confidentiality rules still apply — never share information about the person you support with family members without explicit consent.</p>`,
        },
        {
          slug: 'prs-advocacy-checkpoint',
          title: 'Advocacy and Person-Centered Support — Knowledge Check',
          order: 6,
          domainKey: 'advocacy',
          objective:
            'Demonstrate understanding of advocacy, motivational interviewing, and resource navigation.',
          durationMinutes: 30,
          passingScore: 80,
          content: `<p><strong>Module 3 Knowledge Check — Advocacy and Person-Centered Support.</strong> Advocacy means standing with a person so their voice carries in rooms where decisions are made about them — and building their ability to speak for themselves. You speak with people, not for them, and never over them. At the systems level, advocacy works to remove the policies and practices that block recovery for everyone.</p><p>Review the essentials: motivational interviewing is the conversation engine of peer support. Its spirit is partnership, acceptance, compassion, and evocation, and its skills are OARS — open questions, affirmations, reflective listening, and summaries. When a person pushes back, you roll with resistance and reflect; arguing only hardens it. Goals belong to the participant and work best as SMART goals — specific, measurable, achievable, relevant, and time-bound — broken into small weekly steps with a plan for barriers.</p><p>Referrals are not hand-offs of paper. A warm handoff introduces the person directly, checks eligibility first, and closes the loop by confirming the connection happened. Indiana 211 is your always-available starting point for local resources. Families and natural supports are part of recovery when the participant wants them involved — and confidentiality still governs everything you share. You must score at least 80 percent to proceed; review and retake if needed.</p>`,
          quizQuestions: [
            {
              id: 'prs-a-q1',
              question: 'Which of the following best describes a SMART goal?',
              options: [
                '"I want to get better"',
                '"I will attend three NA meetings this week and call my sponsor after each one"',
                '"I will try to stay sober"',
                '"I want to find a job someday"',
              ],
              correctAnswer: 1,
              explanation:
                'SMART goals are Specific, Measurable, Achievable, Relevant, and Time-bound. Option B meets all five criteria.',
            },
            {
              id: 'prs-a-q2',
              question: 'In motivational interviewing, "rolling with resistance" means:',
              options: [
                'Arguing until the person agrees with you',
                "Ignoring the person's concerns",
                'Not arguing when someone pushes back — reflecting the resistance instead',
                'Ending the session when resistance occurs',
              ],
              correctAnswer: 2,
              explanation:
                'Rolling with resistance means not fighting it. Reflect what you hear and let the person process at their own pace.',
            },
            {
              id: 'prs-a-q3',
              question: 'A warm referral is:',
              options: [
                'Giving someone a phone number and wishing them luck',
                'Personally introducing the person to the resource and following up',
                "Sending an email on the person's behalf",
                'Scheduling the appointment for the person without their input',
              ],
              correctAnswer: 1,
              explanation:
                'A warm referral involves personal connection and follow-up — it is far more effective than a cold handoff.',
            },
            {
              id: 'prs-a-q4',
              question: "Indiana's primary resource navigation line is:",
              options: ['911', '988', '211', '311'],
              correctAnswer: 2,
              explanation:
                '211 connects callers to local resources for housing, food, utilities, and more. It is a key tool for PRS resource navigation.',
            },
            {
              id: 'prs-a-q5',
              question:
                'When can you share information about the person you support with their family members?',
              options: [
                'Whenever the family asks',
                "Only with the person's explicit written consent",
                'When you think it would help the family understand',
                'Never — family is never involved in recovery',
              ],
              correctAnswer: 1,
              explanation:
                'Confidentiality rules apply to family members too. You need explicit consent before sharing any information.',
            },
          ],
        },
      ],
    },
    // MODULE 4
    {
      slug: 'prs-cultural',
      title: 'Cultural Competency and Trauma-Informed Care',
      orderIndex: 4,
      domainKey: 'cultural_competency',
      minLessons: 5,
      maxLessons: 6,
      quizRequired: true,
      practicalRequired: false,
      isCritical: false,
      requiredLessonTypes: [{ lessonType: 'checkpoint', requiredCount: 1 }],
      competencies: [
        {
          competencyKey: 'cultural_humility',
          isCritical: false,
          minimumTouchpoints: 1,
          assessmentMethod: 'quiz',
        },
      ],
      lessons: [
        {
          slug: 'prs-cultural-lesson-1',
          title: 'Cultural Humility in Peer Support',
          order: 1,
          domainKey: 'cultural_competency',
          objective:
            'Distinguish cultural humility from cultural competency and apply it in peer support practice.',
          durationMinutes: 60,
          content: `<p>Cultural competency — the idea that you can become fully competent in another culture — has largely been replaced by the concept of cultural humility. Cultural humility is an ongoing process of self-reflection and learning, not a destination you reach. It requires acknowledging that you will never fully understand another person's cultural experience.</p><p>Cultural humility has three core components: lifelong learning and critical self-reflection, recognizing and challenging power imbalances, and developing institutional accountability. As a PRS, this means continuously examining your own biases, listening more than you speak, and advocating for systems that serve all people equitably.</p><p>Race, ethnicity, gender identity, sexual orientation, religion, socioeconomic status, disability, and immigration status all shape how people experience addiction, recovery, and the systems designed to help them. A Black man in recovery navigates different barriers than a white woman. A transgender person faces different risks in a shelter than a cisgender person. These differences are real and must be acknowledged.</p><p>Ask, don't assume. "What should I know about your background that would help me support you better?" is a powerful question. It signals respect and opens space for the person to share what matters to them — on their terms.</p><p>Examine your own cultural background and biases. What assumptions do you carry about people who are different from you? Where did those assumptions come from? Regular supervision and peer consultation are essential tools for this ongoing self-examination.</p>`,
        },
        {
          slug: 'prs-cultural-lesson-2',
          title: 'Trauma-Informed Care Principles',
          order: 2,
          domainKey: 'cultural_competency',
          objective:
            "Apply SAMHSA's six principles of trauma-informed care in peer support interactions.",
          durationMinutes: 60,
          content: `<p>Trauma is nearly universal among people seeking recovery support. Adverse childhood experiences (ACEs), community violence, domestic abuse, sexual assault, and systemic oppression all leave lasting marks on the brain and body. Trauma-informed care (TIC) means recognizing this reality and responding in ways that do not re-traumatize.</p><p>SAMHSA's six principles of trauma-informed care are: Safety, Trustworthiness and Transparency, Peer Support, Collaboration and Mutuality, Empowerment and Choice, and Cultural, Historical, and Gender Issues. These principles apply to every interaction, not just crisis situations.</p><p>Safety means creating physical and emotional environments where people feel secure. This includes your tone of voice, your body language, the physical space where you meet, and the predictability of your behavior. Trauma survivors are hypervigilant — they read every signal you send.</p><p>Trustworthiness and transparency mean doing what you say you will do and being honest about what you can and cannot offer. Trauma survivors have often been let down by people in positions of trust. Consistency and honesty rebuild that trust over time.</p><p>Empowerment and choice are antidotes to the powerlessness that trauma creates. Offer choices whenever possible — where to meet, what to discuss, how to proceed. Even small choices restore a sense of agency that trauma has taken away.</p><p>Avoid re-traumatization by not requiring people to repeatedly tell their trauma story. You do not need to know the details of what happened to someone in order to support them effectively. Focus on the present and the future, not the past.</p>`,
        },
        {
          slug: 'prs-cultural-lesson-3',
          title: 'Working with Diverse Populations',
          order: 3,
          domainKey: 'cultural_competency',
          objective:
            'Identify specific considerations for supporting LGBTQ+, justice-involved, and veteran populations.',
          durationMinutes: 60,
          content: `<p>Peer support is most effective when it is tailored to the specific experiences and needs of the person being supported. Several populations face unique barriers in recovery that require specific knowledge and sensitivity.</p><p>LGBTQ+ individuals experience higher rates of substance use disorder than the general population, largely due to minority stress — the chronic stress of navigating a world that marginalizes their identity. Affirming language, knowledge of LGBTQ+-specific resources, and a non-judgmental stance are essential. Never assume someone's pronouns or sexual orientation — ask.</p><p>Justice-involved individuals face significant barriers to recovery: limited housing options, employment discrimination, loss of benefits, and the ongoing stress of supervision requirements. Know the specific restrictions that apply to people on probation or parole in Indiana, and help individuals navigate these systems without judgment.</p><p>Veterans carry unique experiences of trauma, loss, and identity transition. Many struggle with moral injury — the damage done when actions violate one's moral code. The VA system offers specific peer support services for veterans; know how to connect veterans to these resources while also supporting them in civilian recovery communities.</p><p>Pregnant and parenting women in recovery face stigma, fear of child welfare involvement, and limited access to gender-responsive treatment. Indiana has specific programs for this population — know them. Support without judgment is especially critical here; shame is a barrier to treatment, not a motivator.</p><p>In all cases, let the person define their own identity and needs. Your job is to listen, learn, and connect — not to categorize or assume.</p>`,
        },
        {
          slug: 'prs-cultural-lesson-4',
          title: 'Addressing Stigma in Recovery',
          order: 4,
          domainKey: 'cultural_competency',
          objective:
            'Identify forms of stigma affecting people in recovery and use person-first language effectively.',
          durationMinutes: 60,
          content: `<p>Stigma is one of the greatest barriers to recovery. It exists in three forms: public stigma (negative attitudes held by society), self-stigma (internalized shame), and structural stigma (policies and practices that discriminate against people in recovery). As a PRS, you combat all three.</p><p>Language matters enormously in reducing stigma. Person-first language — "person with a substance use disorder" rather than "addict" or "junkie" — affirms the humanity of the individual. The words we use shape how we think, and how we think shapes how we act.</p><p>Self-stigma is particularly damaging because it comes from within. When people believe they are fundamentally broken or unworthy of recovery, they are less likely to seek help and more likely to relapse. Your lived experience is a powerful antidote to self-stigma — you are proof that recovery is possible.</p><p>Structural stigma shows up in policies that deny housing, employment, and benefits to people with criminal records related to substance use. Advocacy for policy change is part of the PRS role. Know the laws in Indiana that affect people in recovery and connect individuals to legal aid when their rights are violated.</p><p>In your own practice, examine the language you use. Do you refer to a positive drug test as "dirty"? Do you describe someone who relapses as "failing"? These words carry stigma even when used casually. Commit to language that reflects the dignity of every person you serve.</p>`,
        },
        {
          slug: 'prs-cultural-lesson-5',
          title: 'Self-Care and Preventing Compassion Fatigue',
          order: 5,
          domainKey: 'cultural_competency',
          objective: 'Identify signs of compassion fatigue and develop a personal self-care plan.',
          durationMinutes: 60,
          content: `<p>Peer support work is deeply rewarding — and deeply demanding. You are regularly exposed to trauma, crisis, grief, and loss. Without intentional self-care, this exposure leads to compassion fatigue: a state of emotional exhaustion that diminishes your ability to empathize and support others effectively.</p><p>Signs of compassion fatigue include: emotional exhaustion, cynicism, reduced empathy, difficulty concentrating, physical symptoms (headaches, sleep disruption), and a sense of hopelessness about the work. If you recognize these signs in yourself, take them seriously — they are not weakness, they are warning signals.</p><p>Secondary traumatic stress (STS) is a related condition that occurs when you are exposed to the traumatic experiences of the people you support. Symptoms mirror PTSD: intrusive thoughts, avoidance, hypervigilance, and emotional numbing. STS requires professional support — not just self-care strategies.</p><p>A personal self-care plan addresses all eight dimensions of wellness. Physical self-care includes sleep, nutrition, and exercise. Emotional self-care includes therapy, journaling, and creative expression. Social self-care includes maintaining relationships outside of work. Spiritual self-care includes whatever gives you meaning and purpose.</p><p>Supervision is not optional — it is self-care. Regular check-ins with your supervisor allow you to process difficult cases, receive guidance, and maintain perspective. If your organization does not offer regular supervision, advocate for it. You cannot pour from an empty cup.</p>`,
        },
        {
          slug: 'prs-cultural-checkpoint',
          title: 'Cultural Competency and Trauma-Informed Care — Knowledge Check',
          order: 6,
          domainKey: 'cultural_competency',
          objective:
            'Demonstrate understanding of cultural humility, trauma-informed care, and self-care.',
          durationMinutes: 30,
          passingScore: 80,
          content: `<p><strong>Module 4 Knowledge Check — Cultural Competency and Trauma-Informed Care.</strong> You will serve people whose lives do not look like yours. Cultural humility — a lifelong practice of self-reflection, curiosity, and correction — replaces any claim of having mastered another person's culture. Your assumptions are always in the room; the professional skill is noticing them before they steer your work.</p><p>Review the essentials: trauma is widespread among people seeking recovery, and services can either heal or re-traumatize. A trauma-informed approach realizes how trauma works, recognizes its signs, responds through every policy and practice, and actively resists re-traumatization. Its principles are safety; trustworthiness and transparency; peer support; collaboration; empowerment, voice, and choice; and attention to cultural, historical, and gender issues. When a participant is triggered, you offer grounding and choice — never punishment or control.</p><p>Stigma operates at three levels — public, self, and structural — and direct, respectful contact with people in recovery is the strongest known antidote. Finally, this module covered your own sustainability: compassion fatigue, secondary traumatic stress, and burnout are occupational hazards with warning signs, and supervision plus a written self-care plan are professional duties, not luxuries. You must score at least 80 percent to proceed; review and retake if needed.</p>`,
          quizQuestions: [
            {
              id: 'prs-c-q1',
              question: 'Cultural humility differs from cultural competency in that it:',
              options: [
                'Requires mastery of specific cultural facts',
                'Is an ongoing process of self-reflection, not a destination',
                'Applies only to racial and ethnic differences',
                'Is only relevant in clinical settings',
              ],
              correctAnswer: 1,
              explanation:
                'Cultural humility is a lifelong process of learning and self-reflection — you never "arrive" at full competency in another person\'s culture.',
            },
            {
              id: 'prs-c-q2',
              question:
                "Which of SAMHSA's trauma-informed care principles involves offering choices to restore a sense of agency?",
              options: ['Safety', 'Trustworthiness', 'Empowerment and Choice', 'Peer Support'],
              correctAnswer: 2,
              explanation:
                'Empowerment and Choice directly addresses the powerlessness that trauma creates by offering meaningful choices in every interaction.',
            },
            {
              id: 'prs-c-q3',
              question: 'Person-first language means:',
              options: [
                "Always putting the person's name first in documentation",
                'Using terms like "addict" to be direct and honest',
                'Saying "person with a substance use disorder" rather than "addict"',
                'Avoiding any mention of substance use',
              ],
              correctAnswer: 2,
              explanation:
                'Person-first language affirms the humanity of the individual by describing the condition they have, not defining them by it.',
            },
            {
              id: 'prs-c-q4',
              question: 'Compassion fatigue is best described as:',
              options: [
                'Feeling tired after a long shift',
                "Emotional exhaustion from regular exposure to others' trauma that reduces empathy",
                "Disagreeing with a person's recovery choices",
                'Being too emotionally invested in outcomes',
              ],
              correctAnswer: 1,
              explanation:
                'Compassion fatigue is a serious occupational hazard in peer support work — it requires intentional self-care and supervision to prevent and address.',
            },
            {
              id: 'prs-c-q5',
              question: 'When working with LGBTQ+ individuals, you should:',
              options: [
                'Assume their pronouns based on appearance',
                'Ask about their pronouns and use affirming language',
                'Avoid discussing identity to keep things professional',
                'Refer them only to LGBTQ+-specific programs',
              ],
              correctAnswer: 1,
              explanation:
                'Asking about pronouns and using affirming language signals respect and creates safety. Never assume — always ask.',
            },
          ],
        },
      ],
    },
    // MODULE 5
    {
      slug: 'prs-documentation',
      title: 'Documentation and Service Coordination',
      orderIndex: 5,
      domainKey: 'documentation',
      minLessons: 5,
      maxLessons: 6,
      quizRequired: true,
      practicalRequired: false,
      isCritical: false,
      requiredLessonTypes: [{ lessonType: 'checkpoint', requiredCount: 1 }],
      competencies: [
        {
          competencyKey: 'documentation_skills',
          isCritical: false,
          minimumTouchpoints: 1,
          assessmentMethod: 'quiz',
        },
      ],
      lessons: [
        {
          slug: 'prs-documentation-lesson-1',
          title: 'Why Documentation Matters in Peer Support',
          order: 1,
          domainKey: 'documentation',
          objective:
            'Explain the purpose of documentation in peer support and its role in service quality.',
          durationMinutes: 60,
          content: `<p>Documentation is not paperwork for its own sake — it is a professional and ethical obligation that protects the people you serve, supports continuity of care, and demonstrates the value of peer support services. In an era when peer support is increasingly reimbursed by Medicaid, accurate documentation is also a financial necessity.</p><p>Good documentation serves multiple purposes: it creates a record of the services provided, supports communication among care team members, provides evidence for billing and reimbursement, protects you legally if your actions are ever questioned, and helps you track the person's progress over time.</p><p>Documentation must be timely, accurate, objective, and complete. Timely means completed as close to the service as possible — ideally the same day. Accurate means reflecting what actually happened, not what you wish had happened. Objective means describing observable behaviors and statements, not your interpretations or judgments. Complete means including all required elements.</p><p>Confidentiality rules apply to documentation. Records must be stored securely — whether paper or electronic. Access must be limited to those with a legitimate need to know. Never leave records visible in public spaces or send them via unsecured email.</p><p>If you make an error in documentation, correct it properly: draw a single line through the error, write the correction, initial and date it. Never erase, white out, or delete entries. In electronic systems, follow your organization's correction protocol. Falsifying records is a serious ethical and legal violation.</p>`,
        },
        {
          slug: 'prs-documentation-lesson-2',
          title: 'Writing Effective Progress Notes',
          order: 2,
          domainKey: 'documentation',
          objective: 'Write clear, objective progress notes using the DAP or SOAP format.',
          durationMinutes: 60,
          content: `<p>Progress notes are the primary documentation tool for peer support services. They record what happened during a contact, what the person said and did, and what the next steps are. Two common formats are DAP (Data, Assessment, Plan) and SOAP (Subjective, Objective, Assessment, Plan).</p><p>In the DAP format: Data includes objective observations and direct quotes from the person. Assessment includes your interpretation of the data — what it means for the person's recovery. Plan includes the next steps agreed upon by you and the person.</p><p>Example DAP note: "Data: Met with client for 45-minute in-person session. Client reported attending 3 NA meetings this week and stated 'I feel more connected to my recovery community.' Client appeared calm and engaged. Assessment: Client is demonstrating increased engagement with recovery supports and reports improved sense of community connection. Plan: Client will continue attending NA meetings and will contact sponsor before next session. Follow-up scheduled for [date]."</p><p>Avoid vague language like "client doing well" or "good session." Be specific. What did the person say? What did you observe? What did you do? Specific documentation tells a story that vague documentation cannot.</p><p>Avoid clinical language that is outside your scope of practice. You do not diagnose, assess mental status, or make clinical recommendations. Describe what you observe and what the person reports — leave clinical interpretation to licensed clinicians.</p>`,
        },
        {
          slug: 'prs-documentation-lesson-3',
          title: 'Service Coordination and Care Team Communication',
          order: 3,
          domainKey: 'documentation',
          objective:
            'Coordinate services effectively with care team members while maintaining confidentiality.',
          durationMinutes: 60,
          content: `<p>Peer support does not happen in isolation. Most people you support are also connected to other services — treatment providers, case managers, housing workers, probation officers, and healthcare providers. Effective service coordination means communicating with these partners in ways that support the person's recovery without violating their confidentiality.</p><p>Before sharing any information with a care team member, obtain written consent from the person you support. The consent form should specify: who you can share information with, what information can be shared, and for how long the consent is valid. Review consent forms regularly and update them as the person's care team changes.</p><p>Care team meetings — sometimes called wraparound meetings or case conferences — bring together all of a person's service providers to coordinate care. As a PRS, your role in these meetings is to represent the person's voice and perspective. Before the meeting, ask the person: "What do you want the team to know? What are your priorities right now?"</p><p>Warm handoffs are a best practice in service coordination. When referring someone to a new provider, make a personal introduction — by phone, in person, or via a joint meeting. This reduces the likelihood that the person will fall through the cracks between services.</p><p>When care team members disagree about the best approach for a person, your role is to advocate for the person's stated preferences — not to take sides in a clinical debate. "What does [person's name] want?" is always the right question to bring the team back to center.</p>`,
        },
        {
          slug: 'prs-documentation-lesson-4',
          title: 'Medicaid Billing and Reimbursable Services',
          order: 4,
          domainKey: 'documentation',
          objective:
            'Identify Medicaid-reimbursable peer support services and documentation requirements in Indiana.',
          durationMinutes: 60,
          content: `<p>Indiana Medicaid now reimburses peer recovery support services, making the PRS role financially sustainable within the healthcare system. Understanding what services are reimbursable — and how to document them correctly — is essential for both your organization's financial health and your professional credibility.</p><p>Reimbursable peer support services in Indiana include: individual peer support sessions, group peer support, crisis support, and community-based recovery support activities. Each service type has specific documentation requirements and billing codes. Your organization's billing department will provide the specific codes used in your setting.</p><p>To be reimbursable, services must be: provided by a credentialed PRS, documented in the person's record on the day of service, medically necessary (connected to the person's treatment plan), and delivered within the scope of peer support practice.</p><p>Medical necessity does not mean the person must be in crisis. It means the service is appropriate and beneficial given the person's diagnosis and recovery goals. Your documentation should clearly connect the service to the person's recovery plan.</p><p>Never document services that were not provided. Billing fraud is a federal crime with serious consequences — for you, your organization, and the people you serve. If you are unsure whether a service is reimbursable, ask your supervisor before providing or documenting it.</p>`,
        },
        {
          slug: 'prs-documentation-lesson-5',
          title: 'Crisis Documentation and Incident Reporting',
          order: 5,
          domainKey: 'documentation',
          objective:
            'Document crisis situations and complete incident reports accurately and promptly.',
          durationMinutes: 60,
          content: `<p>Crisis situations require immediate action and careful documentation. Whether you are responding to a suicide risk, a relapse, a medical emergency, or a safety concern, your documentation of the event is critical — for the person's safety, for your legal protection, and for organizational learning.</p><p>Crisis documentation should include: the date, time, and location of the incident; a factual description of what occurred; the person's statements and behaviors; the actions you took; who you notified and when; and the outcome. Write it as soon as possible after the crisis — memory fades quickly and details matter.</p><p>Incident reports are formal organizational documents that record significant events. Your organization will have a specific incident report form and process. Complete it accurately and submit it within the required timeframe — usually 24 hours. Incident reports are not punitive; they are tools for organizational learning and quality improvement.</p><p>After a crisis, follow up with the person as soon as it is safe and appropriate to do so. A crisis is a turning point — it can be an opportunity to deepen the peer support relationship and strengthen the person's recovery plan. Document this follow-up contact as well.</p><p>Debrief with your supervisor after every crisis. Processing what happened — what went well, what you would do differently, how you are feeling — is essential for your own wellbeing and professional growth. Secondary trauma from crisis exposure is real; do not carry it alone.</p><p><strong>Before the paperwork: supporting a person in crisis.</strong> Documentation matters, but the person in front of you comes first. Learn the warning signs of suicide: talking about wanting to die or feeling hopeless, withdrawing from everyone, giving away possessions, sudden calm after deep depression, and increased substance use. When you see them, ask directly and calmly: "Are you thinking about suicide?" Asking does not plant the idea — research and practice both show it opens the door to help. If the answer is yes, stay with the person, listen without judgment, and connect them directly to help: call or text <strong>988</strong> (the Suicide and Crisis Lifeline, answered around the clock), contact your agency's crisis protocol, or call 911 if danger is immediate. Never promise to keep suicidal thoughts secret — that is one of the stated limits of confidentiality. When the person is safe, build or update a written safety plan together: their warning signs, things they can do on their own, people and places that distract or support, contacts they can ask for help, professionals including 988, and how to make their environment safer. Only then document — factually, the same day.</p>`,
        },
        {
          slug: 'prs-documentation-checkpoint',
          title: 'Documentation and Service Coordination — Knowledge Check',
          order: 6,
          domainKey: 'documentation',
          objective:
            'Demonstrate understanding of documentation standards, care coordination, and Medicaid billing.',
          durationMinutes: 30,
          passingScore: 80,
          content: `<p><strong>Module 5 Knowledge Check — Documentation and Service Coordination.</strong> In peer support, if it is not documented, it did not happen. Your notes protect the participant's continuity of care, your agency's ability to bill Indiana Medicaid for peer services, and your own credential when a record is audited. Write every note the same day, in objective, person-first language, describing what was seen and heard — never labels, guesses, or judgments.</p><p>Review the essentials: a complete note records the service provided, the person's response, progress toward their own recovery plan goals, and the next steps, with actual start and stop times. Coordination with the care team happens only within signed releases of information, sharing the minimum necessary for the purpose. A service is billable only when it is delivered by a credentialed peer, documented, tied to the person's plan, and within peer scope — and documenting a service that never occurred is fraud, full stop.</p><p>Crisis work carries the heaviest documentation duty. Know the warning signs of suicide, ask about it directly and calmly, build safety plans with participants, and use 988 — call or text, any hour — and warm handoffs rather than leaving a person alone with a phone number. Incident reports record facts promptly and without speculation. You must score at least 80 percent to proceed; review and retake if needed.</p>`,
          quizQuestions: [
            {
              id: 'prs-d-q1',
              question: 'In the DAP progress note format, "D" stands for:',
              options: ['Diagnosis', 'Data', 'Duration', 'Discharge'],
              correctAnswer: 1,
              explanation:
                'DAP stands for Data, Assessment, Plan. Data includes objective observations and direct quotes from the person.',
            },
            {
              id: 'prs-d-q2',
              question: 'If you make an error in a paper progress note, you should:',
              options: [
                'Use white-out to cover the error',
                'Erase the error completely',
                'Draw a single line through the error, write the correction, and initial and date it',
                'Start a new note and discard the old one',
              ],
              correctAnswer: 2,
              explanation:
                'Proper error correction preserves the original entry while clearly marking the correction. Erasing or using white-out is never acceptable in professional records.',
            },
            {
              id: 'prs-d-q3',
              question: 'Before sharing information with a care team member, you must:',
              options: [
                'Get verbal permission from the person',
                'Obtain written consent specifying who, what, and for how long',
                'Notify your supervisor',
                'Confirm the team member has a license',
              ],
              correctAnswer: 1,
              explanation:
                "Written consent is required before sharing any information. It must specify who can receive information, what can be shared, and the consent's duration.",
            },
            {
              id: 'prs-d-q4',
              question:
                'For a peer support service to be Medicaid-reimbursable in Indiana, it must be:',
              options: [
                'Provided by a licensed clinician',
                'Documented on the day of service by a credentialed PRS',
                "Approved by the person's insurance company in advance",
                'Conducted in a clinical setting only',
              ],
              correctAnswer: 1,
              explanation:
                'Reimbursable services must be provided by a credentialed PRS and documented on the day of service, among other requirements.',
            },
            {
              id: 'prs-d-q5',
              question: 'Incident reports should be submitted:',
              options: [
                'Within one week of the incident',
                'Only if the incident resulted in harm',
                "Within 24 hours, following your organization's protocol",
                'Only when requested by a supervisor',
              ],
              correctAnswer: 2,
              explanation:
                'Incident reports are typically required within 24 hours. They are tools for organizational learning, not punishment.',
            },
          ],
        },
      ],
    },
    // MODULE 6
    {
      slug: 'prs-career',
      title: 'Career Readiness and Professional Development',
      orderIndex: 6,
      domainKey: 'career_readiness',
      minLessons: 5,
      maxLessons: 7,
      quizRequired: true,
      practicalRequired: false,
      isCritical: false,
      requiredLessonTypes: [
        { lessonType: 'checkpoint', requiredCount: 1 },
        { lessonType: 'exam', requiredCount: 1 },
      ],
      competencies: [
        {
          competencyKey: 'career_skills',
          isCritical: false,
          minimumTouchpoints: 1,
          assessmentMethod: 'quiz',
        },
      ],
      lessons: [
        {
          slug: 'prs-career-lesson-1',
          title: 'The PRS Job Market in Indiana',
          order: 1,
          domainKey: 'career_readiness',
          objective:
            'Identify career pathways, job titles, and salary expectations for credentialed PRS in Indiana.',
          durationMinutes: 60,
          content: `<p>The demand for Peer Recovery Specialists in Indiana is growing rapidly. As the state expands Medicaid reimbursement for peer support services and invests in behavioral health infrastructure, credentialed PRS are increasingly sought by a wide range of employers.</p><p>Common job titles for PRS include: Peer Recovery Specialist, Peer Support Specialist, Recovery Coach, Community Health Worker (Behavioral Health), Peer Navigator, and Recovery Community Outreach Worker. Some organizations use different titles for the same role — always read the job description carefully.</p><p>Employers hiring PRS in Indiana include: community mental health centers, Certified Community Behavioral Health Clinics (CCBHCs), Recovery Community Organizations (RCOs), hospital systems, federally qualified health centers (FQHCs), drug courts, re-entry programs, and county jails and prisons.</p><p>Entry-level PRS positions in Indiana typically pay between $16 and $22 per hour, with full-time positions offering benefits. With experience and additional credentials, PRS can advance to supervisory roles, program coordination, or training positions with salaries ranging from $40,000 to $60,000 annually.</p><p>The PRS credential is a stepping stone, not a ceiling. Many PRS go on to pursue additional education in social work, counseling, or public health. Your lived experience combined with professional training is a powerful foundation for a long career in behavioral health.</p>`,
        },
        {
          slug: 'prs-career-lesson-2',
          title: 'Resume Writing and Job Applications',
          order: 2,
          domainKey: 'career_readiness',
          objective:
            'Create a professional resume that highlights PRS credentials and lived experience appropriately.',
          durationMinutes: 60,
          content: `<p>Your resume is your first impression. For PRS positions, it should highlight both your professional credentials and — if you choose — your lived experience with recovery. Many employers in this field value lived experience as a qualification, not a liability.</p><p>A strong PRS resume includes: contact information, a professional summary (2-3 sentences describing your background and goals), your PRS credential and any other relevant certifications, work and volunteer experience, education, and relevant skills.</p><p>The professional summary is your elevator pitch. Example: "Indiana-credentialed Peer Recovery Specialist with 3 years of experience supporting individuals in recovery from substance use disorder. Skilled in motivational interviewing, crisis support, and community resource navigation. Committed to person-centered, trauma-informed care."</p><p>Disclosing your lived experience on a resume is a personal decision. Many PRS choose to include a brief statement like "Brings personal lived experience with recovery" in their summary. This can be a powerful differentiator — but it is never required. Make the choice that feels right for you and the position you are applying for.</p><p>Tailor your resume to each position. Read the job description carefully and use the same language in your resume. If the posting says "motivational interviewing," use that phrase — not "MI" or "counseling techniques." Applicant tracking systems scan for keywords, and so do hiring managers.</p>`,
        },
        {
          slug: 'prs-career-lesson-3',
          title: 'Interview Skills and Professional Presence',
          order: 3,
          domainKey: 'career_readiness',
          objective: 'Prepare for and perform effectively in a PRS job interview.',
          durationMinutes: 60,
          content: `<p>The job interview is your opportunity to demonstrate not just your knowledge, but your professional presence — the way you carry yourself, communicate, and connect with others. For PRS positions, interviewers are often assessing your interpersonal skills as much as your credentials.</p><p>Prepare for common PRS interview questions: "Tell me about your recovery journey and how it informs your work." "Describe a time you supported someone through a crisis." "How do you maintain professional boundaries?" "What would you do if a person you support relapsed?" Practice your answers out loud before the interview.</p><p>The STAR method (Situation, Task, Action, Result) is a useful framework for behavioral interview questions. "Tell me about a time you..." questions are best answered with a specific story: describe the situation, your role, what you did, and what happened as a result.</p><p>Professional appearance matters. Dress one level above what you expect the workplace dress code to be. Arrive 10-15 minutes early. Bring copies of your resume and credential. Make eye contact, listen actively, and ask thoughtful questions about the role and organization.</p><p>After the interview, send a thank-you email within 24 hours. Reference something specific from the conversation to show you were engaged. This small gesture sets you apart from candidates who do not follow up.</p>`,
        },
        {
          slug: 'prs-career-lesson-4',
          title: 'Maintaining Your Credential and Continuing Education',
          order: 4,
          domainKey: 'career_readiness',
          objective:
            'Identify continuing education requirements for PRS credential renewal in Indiana.',
          durationMinutes: 60,
          content: `<p>Earning your PRS credential is the beginning, not the end. Maintaining your credential requires ongoing continuing education, adherence to the code of ethics, and renewal at regular intervals. Staying current is both a professional obligation and a commitment to the people you serve.</p><p>Indiana's PRS credential renewal requirements include a specified number of continuing education hours per renewal period. Check with DMHA or your credentialing body for the current requirements, as these may change. Keep records of all trainings you attend — certificates, sign-in sheets, and transcripts.</p><p>Continuing education opportunities include: conferences (Indiana Recovery Alliance, NAADAC, SAMHSA), online trainings, in-person workshops, webinars, and college courses. Many are free or low-cost for credentialed PRS. Your employer may also offer or fund continuing education — ask.</p><p>Supervision is a form of continuing education. Regular supervision with a qualified supervisor helps you process difficult cases, develop new skills, and maintain ethical practice. If your organization does not provide regular supervision, advocate for it — it is a professional standard, not a luxury.</p><p>Consider joining professional associations: the Indiana Recovery Alliance, NAADAC (National Association for Addiction Professionals), and the Association of Recovery Community Organizations (ARCO) all offer resources, networking, and advocacy opportunities for PRS. Your professional community is a source of support and growth throughout your career.</p><p><strong>The exact renewal numbers for Indiana's pathways.</strong> For the DMHA <strong>CPSP</strong>, renewal runs on a two-year cycle requiring 40 hours of continuing education, with ethics training completed every year — do not let ethics hours pile up to the end of the cycle. For ICAADA's <strong>CPRC</strong>, renewal is also on a two-year cycle with continuing education that must include peer ethics hours; the CPRC-A is not renewable — it is a two-year bridge during which you complete 500 hours of peer work and 25 hours of supervision to advance to the full CPRC. Whichever pathway you hold, three habits protect you: calendar your renewal date the day your credential arrives, file every training certificate in your own record the week you earn it, and confirm current requirements with the credentialing body each cycle, because DMHA and ICAADA both update standards. Practicing or billing under a lapsed credential is an ethics violation and a billing liability — renewal is part of the job, not an errand.</p>`,
        },
        {
          slug: 'prs-career-lesson-5',
          title: 'Building Your Professional Network',
          order: 5,
          domainKey: 'career_readiness',
          objective:
            'Develop a professional network strategy to support career growth in peer recovery.',
          durationMinutes: 60,
          content: `<p>Your professional network is one of your most valuable career assets. In the behavioral health field, many positions are filled through relationships — people hire people they know and trust. Building your network intentionally and authentically opens doors that credentials alone cannot.</p><p>Start with the relationships you already have: supervisors, colleagues, trainers, and community partners. Nurture these relationships by staying in touch, offering help when you can, and expressing genuine interest in their work. Networking is not transactional — it is relational.</p><p>LinkedIn is a professional networking platform that is increasingly used in the behavioral health field. Create a profile that reflects your credentials, experience, and professional interests. Connect with colleagues, join relevant groups, and share content that demonstrates your knowledge and values.</p><p>Attend community events, conferences, and coalition meetings. Introduce yourself, exchange contact information, and follow up within 48 hours. A brief email — "It was great to meet you at the Indiana Recovery Alliance conference. I'd love to stay connected." — is all it takes to begin a professional relationship.</p><p>Mentorship is a powerful form of networking. Seek out experienced PRS, supervisors, and behavioral health leaders who can offer guidance and open doors. Be willing to serve as a mentor to newer PRS as your career develops. Giving back to the profession strengthens the entire field — and your place in it.</p>`,
        },
        {
          slug: 'prs-career-checkpoint',
          title: 'Career Readiness — Knowledge Check',
          order: 6,
          domainKey: 'career_readiness',
          objective:
            'Demonstrate understanding of career pathways, credential maintenance, and professional development.',
          durationMinutes: 30,
          passingScore: 80,
          content: `<p><strong>Module 6 Knowledge Check — Career Readiness and Professional Development.</strong> You are entering a growing profession. Credentialed peers work in hospitals, treatment centers, recovery community organizations, certified community behavioral health clinics, courts, and re-entry programs across Indiana. Employers hire for the credential, for supervised experience, and for the professional presence this module practiced — punctuality, documentation discipline, and conduct that represents the whole profession well.</p><p>Review the essentials: a functional resume translates lived and volunteer experience into the skill language employers use, and behavioral interview questions are answered with the STAR method — situation, task, action, result. Your recovery story in an interview is ninety seconds, purposeful, and pointed at the employer's needs. References are supervisors and trainers, never people you have served.</p><p>Your credential is maintained, not owned. Indiana peer credentials renew on a two-year cycle with continuing education that includes ethics training; letting a credential lapse while billing for services creates liability for you and your employer. Keep your own training record of every certificate. The final exam follows this check — it samples all six modules, and this course requires 80 percent to pass. You must score at least 80 percent on this check to proceed; review and retake if needed.</p>`,
          quizQuestions: [
            {
              id: 'prs-cr-q1',
              question: 'Which of the following is a common employer of PRS in Indiana?',
              options: [
                'Department of Motor Vehicles',
                'Certified Community Behavioral Health Clinics (CCBHCs)',
                'Indiana State Police',
                'Department of Education',
              ],
              correctAnswer: 1,
              explanation:
                'CCBHCs are a primary employer of PRS in Indiana, along with community mental health centers, RCOs, and hospital systems.',
            },
            {
              id: 'prs-cr-q2',
              question: 'The STAR method in job interviews stands for:',
              options: [
                'Skills, Training, Attitude, Results',
                'Situation, Task, Action, Result',
                'Strengths, Talents, Abilities, Readiness',
                'Support, Trust, Advocacy, Recovery',
              ],
              correctAnswer: 1,
              explanation:
                'STAR (Situation, Task, Action, Result) is a framework for answering behavioral interview questions with specific, structured stories.',
            },
            {
              id: 'prs-cr-q3',
              question: 'Disclosing your lived experience with recovery on a resume is:',
              options: [
                'Required for all PRS positions',
                'A personal decision that is never required',
                'Prohibited by HIPAA',
                'Only appropriate for peer-run organizations',
              ],
              correctAnswer: 1,
              explanation:
                'Disclosing lived experience is a personal choice. Many PRS choose to include it as a differentiator, but it is never required.',
            },
            {
              id: 'prs-cr-q4',
              question: 'After a job interview, you should:',
              options: [
                'Wait for the employer to contact you',
                'Send a thank-you email within 24 hours referencing something specific from the conversation',
                'Call the employer every day until you hear back',
                'Post about the interview on social media',
              ],
              correctAnswer: 1,
              explanation:
                'A timely, specific thank-you email demonstrates professionalism and sets you apart from candidates who do not follow up.',
            },
            {
              id: 'prs-cr-q5',
              question: 'Continuing education for PRS credential renewal in Indiana is:',
              options: [
                'Optional — only required if you want a promotion',
                'Required — check with DMHA for current hour requirements',
                'Only required after a disciplinary action',
                'Provided automatically by your employer',
              ],
              correctAnswer: 1,
              explanation:
                'Continuing education is required for credential renewal. Requirements are set by DMHA and may change — always verify current requirements.',
            },
          ],
        },
        {
          slug: 'prs-career-exam',
          title: 'Indiana Peer Recovery Specialist — Final Exam',
          order: 7,
          domainKey: 'career_readiness',
          objective: 'Demonstrate mastery of all Indiana PRS competency domains.',
          durationMinutes: 120,
          passingScore: 80,
          content: `<p><strong>Indiana Peer Recovery Specialist — Final Exam.</strong> This exam samples all six modules of the course: foundations of peer recovery, ethics and boundaries, advocacy and person-centered support, cultural competency and trauma-informed care, documentation and service coordination, and career readiness. It is built to mirror the competency domains used by Indiana's credentialing pathways — advocacy, ethical responsibility, mentoring and education, and recovery and wellness support — the same domains tested by the IC&amp;RC Peer Recovery exam taken for ICAADA's CPRC-A and CPRC credentials, and reflected in the DMHA Certified Peer Support Professional (CPSP) pathway.</p><p><strong>Standard:</strong> you must score at least 80 percent to pass this course exam and earn your certificate of completion. Read every scenario fully before choosing; several questions describe situations you will meet in real practice, where the correct answer is the one that protects the participant, stays inside peer scope, and follows the code of ethics. If you do not pass, review the lessons in the domains you missed and retake the exam — your instructor can see which domains need work.</p><p><strong>Before you begin:</strong> passing this course exam completes your training with Elevate for Humanity; it does not by itself issue a state credential. Your credential comes from DMHA (CPSP) or ICAADA (CPRC-A, then CPRC) after you meet that body's application, training, and examination requirements. The career module's lessons and your completion certificate will guide your application. Take a breath, work steadily, and answer as the professional you are becoming.</p>`,
          quizQuestions: [
            {
              id: 'prs-mc-1',
              question: 'What is the defining qualification of a Peer Recovery Specialist?',
              options: [
                'A clinical license in counseling or social work',
                'Lived experience with recovery from a mental health and/or substance use condition, used intentionally to support others',
                'A medical degree with a specialty in addiction medicine',
                'Ten years of employment at a treatment facility',
              ],
              correctAnswer: 1,
              explanation: 'Peer support is built on lived experience of recovery. The specialist\'s own recovery journey, shared purposefully and appropriately, is what makes the role distinct from clinical roles.',
            },
            {
              id: 'prs-mc-2',
              question: 'Which statement best matches SAMHSA\'s working definition of recovery?',
              options: [
                'Recovery is complete the day a person finishes treatment',
                'Recovery requires total abstinence from all prescribed medications',
                'Recovery is a process of change through which individuals improve their health and wellness, live a self-directed life, and strive to reach their full potential',
                'Recovery means a person will never experience symptoms again',
              ],
              correctAnswer: 2,
              explanation: 'SAMHSA defines recovery as a process of change focused on health, home, purpose, and community — not a one-time event or a cure.',
            },
            {
              id: 'prs-mc-3',
              question: 'A participant tells you they are not sure abstinence-based recovery is right for them and asks about other options. What is the person-centered response?',
              options: [
                'Tell them abstinence is the only real recovery and end the discussion',
                'Explore the multiple pathways to recovery — including clinical treatment, faith-based, peer-led, and medication-supported pathways — and support the pathway they choose',
                'Refer them to a clinician and stop meeting with them',
                'Insist they attend a 12-step meeting before you work with them again',
              ],
              correctAnswer: 1,
              explanation: 'Recovery has many pathways. Person-centered peer support honors the individual\'s own goals and choices rather than imposing one pathway.',
            },
            {
              id: 'prs-mc-4',
              question: 'Which of the following is one of the eight dimensions of wellness used in peer recovery work?',
              options: [
                'Financial wellness',
                'Competitive wellness',
                'Institutional wellness',
                'Diagnostic wellness',
              ],
              correctAnswer: 0,
              explanation: 'The eight dimensions of wellness are emotional, environmental, financial, intellectual, occupational, physical, social, and spiritual.',
            },
            {
              id: 'prs-mc-5',
              question: 'In Indiana\'s behavioral health system, a Peer Recovery Specialist primarily works by:',
              options: [
                'Diagnosing mental health conditions and adjusting treatment plans',
                'Prescribing medication for substance use disorders',
                'Using their lived experience to engage, support, and connect participants to recovery resources as part of a care team',
                'Providing individual psychotherapy to participants',
              ],
              correctAnswer: 2,
              explanation: 'Peer specialists in Indiana work on care teams in a non-clinical role: engagement, support, advocacy, and linkage to resources, grounded in lived experience.',
            },
            {
              id: 'prs-mc-6',
              question: 'A participant offers you a $50 gift card at the holidays to thank you for your support. What is the ethical response?',
              options: [
                'Accept it — refusing would damage rapport',
                'Accept it only if no one at your agency finds out',
                'Politely decline, explain your code of ethics and agency policy on gifts, and document the interaction if your agency requires it',
                'Accept it and donate it so it is not a personal benefit',
              ],
              correctAnswer: 2,
              explanation: 'The peer code of ethics and most agency policies prohibit accepting significant gifts from participants because gifts can blur boundaries and create obligations. A polite, explained refusal protects the relationship.',
            },
            {
              id: 'prs-mc-7',
              question: 'Which of the following is a dual relationship that a Peer Recovery Specialist should avoid?',
              options: [
                'Attending the same community recovery event as a participant',
                'Becoming a participant\'s landlord, employer, or romantic partner while providing peer support',
                'Living in the same town as a participant',
                'Having recovered in the same program a participant attends',
              ],
              correctAnswer: 1,
              explanation: 'Dual relationships — romantic, financial, business, or close personal ties outside the peer role — compromise objectivity and can exploit the power difference in the relationship.',
            },
            {
              id: 'prs-mc-8',
              question: 'A participant\'s family member calls and asks what the participant discussed with you. Without a signed release of information, you should:',
              options: [
                'Share general information since family is usually supportive',
                'Confirm only whether the person is enrolled in the program',
                'Neither confirm nor deny the person\'s participation, and explain that confidentiality rules prevent you from discussing anything without written consent',
                'Share information if the family member says it is an emergency',
              ],
              correctAnswer: 2,
              explanation: 'Confidentiality law (HIPAA and, for substance use records, 42 CFR Part 2) bars even confirming someone receives services without their written consent.',
            },
            {
              id: 'prs-mc-9',
              question: 'As a Peer Recovery Specialist in Indiana, you are a mandated reporter. Which situation must you report?',
              options: [
                'A participant tells you they used substances last weekend',
                'A participant tells you they plan to leave treatment against advice',
                'You have reasonable suspicion that a child is being abused or neglected',
                'A participant tells you they dislike their counselor',
              ],
              correctAnswer: 2,
              explanation: 'Indiana law requires reporting suspected child abuse or neglect (to the DCS hotline or law enforcement). A participant\'s own substance use or treatment choices are not reportable events.',
            },
            {
              id: 'prs-mc-10',
              question: 'What should a peer specialist do before sharing a personal recovery story with a participant?',
              options: [
                'Make sure the story is dramatic enough to hold attention',
                'Ask: will sharing this serve the participant\'s recovery, and is this the right time and amount to share?',
                'Share the full story early so the participant trusts them',
                'Only share stories about other participants who succeeded',
              ],
              correctAnswer: 1,
              explanation: 'Self-disclosure in peer support must be intentional, brief, and for the participant\'s benefit — never to meet the specialist\'s own needs.',
            },
            {
              id: 'prs-mc-11',
              question: 'What is the peer specialist\'s role in advocacy?',
              options: [
                'Making all decisions for the participant so nothing goes wrong',
                'Supporting the participant to speak for themselves, and helping remove barriers to the services and rights they choose',
                'Speaking over the participant in meetings so their needs are taken seriously',
                'Keeping the participant away from systems that might frustrate them',
              ],
              correctAnswer: 1,
              explanation: 'Advocacy in peer support builds the participant\'s own voice and self-determination; the specialist supports and accompanies rather than taking over.',
            },
            {
              id: 'prs-mc-12',
              question: 'In motivational interviewing, what does the OARS framework stand for?',
              options: [
                'Observe, Assess, Report, Summarize',
                'Open questions, Affirmations, Reflective listening, Summaries',
                'Options, Agreements, Rules, Steps',
                'Outreach, Advocacy, Resources, Support',
              ],
              correctAnswer: 1,
              explanation: 'OARS — open questions, affirmations, reflective listening, and summaries — are the core communication skills of motivational interviewing.',
            },
            {
              id: 'prs-mc-13',
              question: 'A participant says: \'Part of me wants to stop using, but honestly the weekends with my friends are the only fun I have.\' Which response best reflects motivational interviewing?',
              options: [
                '\'You need to decide — your friends or your recovery.\'',
                '\'Using on weekends will eventually destroy your life.\'',
                '\'On one hand, using is starting to worry you, and on the other hand, those weekends are where you feel connected and have fun. Tell me more about both sides.\'',
                '\'Let\'s not talk about using today; let\'s do your paperwork.\'',
              ],
              correctAnswer: 2,
              explanation: 'Reflective listening that names both sides of the ambivalence — without arguing or warning — invites the participant to explore their own reasons for change.',
            },
            {
              id: 'prs-mc-14',
              question: 'What makes a goal in a recovery plan person-centered?',
              options: [
                'It is written by the clinician in clinical language',
                'It is the same standard goal given to every participant',
                'It is stated in the participant\'s own words, reflects what they want for their life, and includes strengths they already have',
                'It focuses only on stopping all problem behavior',
              ],
              correctAnswer: 2,
              explanation: 'Person-centered planning starts from the participant\'s own goals, words, and strengths — not from a template or a deficit list.',
            },
            {
              id: 'prs-mc-15',
              question: 'A participant needs stable housing before they can focus on other goals. What is the peer specialist\'s best move?',
              options: [
                'Tell them housing is not part of peer support',
                'Help them identify and connect to community housing resources, and support them through the application steps they choose',
                'Let them stay at your home until housing opens up',
                'Complete the entire housing process for them without their involvement',
              ],
              correctAnswer: 1,
              explanation: 'Connecting participants to community resources — and walking alongside them as they use those resources — is a core peer support function. Personal housing crosses a boundary.',
            },
            {
              id: 'prs-mc-16',
              question: 'What is cultural humility in peer support?',
              options: [
                'Memorizing facts about every culture you might encounter',
                'A lifelong stance of learning from each person, recognizing your own biases, and treating the participant as the expert on their own culture and life',
                'Avoiding any discussion of culture or identity',
                'Treating every participant exactly the same regardless of background',
              ],
              correctAnswer: 1,
              explanation: 'Cultural humility is an ongoing practice of self-reflection and learning from the people you serve, not a one-time training or a checklist of cultural facts.',
            },
            {
              id: 'prs-mc-17',
              question: 'Which of the following is one of SAMHSA\'s principles of trauma-informed care?',
              options: [
                'Safety',
                'Compliance',
                'Detachment',
                'Confrontation',
              ],
              correctAnswer: 0,
              explanation: 'SAMHSA\'s six principles are safety; trustworthiness and transparency; peer support; collaboration and mutuality; empowerment, voice, and choice; and attention to cultural, historical, and gender issues.',
            },
            {
              id: 'prs-mc-18',
              question: 'A participant becomes visibly distressed and shuts down when a staff member raises his voice during a group. What is the trauma-informed interpretation?',
              options: [
                'The participant is being manipulative and wants attention',
                'The participant should be confronted about overreacting',
                'The participant may be having a trauma response; the priority is restoring a sense of safety and offering choices',
                'The participant is not ready for recovery and should be discharged',
              ],
              correctAnswer: 2,
              explanation: 'Trauma-informed care asks \'what happened to you?\' rather than \'what is wrong with you?\' and responds to distress by restoring safety, choice, and control.',
            },
            {
              id: 'prs-mc-19',
              question: 'Which statement about stigma is accurate?',
              options: [
                'Stigma only comes from the general public, never from systems',
                'Stigma can be a barrier that discourages people from seeking treatment and recovery supports',
                'Using labels like \'addict\' and \'clean/dirty\' has no effect on participants',
                'People in recovery do not experience self-stigma',
              ],
              correctAnswer: 1,
              explanation: 'Stigma — public, structural, and self-stigma — is a well-documented barrier to treatment and recovery. Person-first, recovery-oriented language is part of the peer role.',
            },
            {
              id: 'prs-mc-20',
              question: 'A peer specialist notices they are exhausted, irritable, and dreading work after months of supporting participants through crises. What is happening and what should they do?',
              options: [
                'This is just part of the job; they should push through silently',
                'These are signs of compassion fatigue and burnout; they should use supervision, restore their own wellness practices, and seek support early',
                'They should take on more participants to rebuild motivation',
                'They should stop documenting so the workload feels smaller',
              ],
              correctAnswer: 1,
              explanation: 'Compassion fatigue and burnout are occupational hazards in peer work. Supervision, self-care across the wellness dimensions, and early help-seeking protect both the specialist and participants.',
            },
            {
              id: 'prs-mc-21',
              question: 'Which progress note is written correctly?',
              options: [
                '\'Participant was lazy and non-compliant again today, clearly not serious about recovery.\'',
                '\'Participant attended our scheduled meeting, identified two job applications to complete this week, and practiced responses for interview questions. Next meeting scheduled for Thursday.\'',
                '\'Participant is doing great, everything is fine, no concerns at all.\'',
                '\'Participant admitted they are a bad parent and a hopeless case.\'',
              ],
              correctAnswer: 1,
              explanation: 'Good documentation is objective, factual, behavior-based, and strengths-oriented. Judgmental labels, vague praise, and quoted self-condemnation do not belong in the record.',
            },
            {
              id: 'prs-mc-22',
              question: 'Why does accurate, timely documentation matter in peer support?',
              options: [
                'It only matters if a supervisor happens to check',
                'It supports continuity of care, communicates with the care team, justifies billed services, and protects the participant and the program legally',
                'It is mainly a way to monitor participants\' private lives',
                'It can be completed at the end of the month from memory',
              ],
              correctAnswer: 1,
              explanation: 'Documentation is a clinical and legal record: it coordinates care, supports reimbursement, and must be completed promptly and accurately.',
            },
            {
              id: 'prs-mc-23',
              question: 'A peer specialist in Indiana may provide Medicaid-reimbursable peer support services when:',
              options: [
                'They work completely independently with no supervision',
                'Services are delivered under an approved plan of care within an agency that bills Medicaid, with required supervision and documentation',
                'They charge participants a separate cash fee for each visit',
                'They bill for time spent on personal errands with the participant',
              ],
              correctAnswer: 1,
              explanation: 'Medicaid-reimbursed peer services in Indiana are delivered through enrolled agencies under a plan of care, with supervision and documentation requirements — not as independent cash practice.',
            },
            {
              id: 'prs-mc-24',
              question: 'At 9 p.m., a participant texts you that they \'don\'t see the point anymore\' and have a plan to hurt themselves. What do you do?',
              options: [
                'Wait until your next shift to mention it',
                'Respond supportively, encourage them to call or text 988 (Suicide and Crisis Lifeline) or emergency services, and follow your agency\'s crisis protocol, notifying your supervisor as required',
                'Promise them you will keep this completely secret',
                'Drive to their home alone to check on them',
              ],
              correctAnswer: 1,
              explanation: 'Possible suicidal intent with a plan is a crisis: engage supportively, connect the person to 988/emergency help, and activate agency crisis protocol and supervision. Never promise secrecy about safety.',
            },
            {
              id: 'prs-mc-25',
              question: 'What is the peer specialist\'s role in service coordination?',
              options: [
                'Replacing the participant\'s counselor, case manager, and prescriber',
                'Communicating (with consent) with the care team, helping the participant prepare for appointments, and following up on referrals so nothing falls through the cracks',
                'Keeping information from the rest of the team to protect the participant',
                'Attending team meetings only when there is a problem',
              ],
              correctAnswer: 1,
              explanation: 'Service coordination means consent-based communication and warm follow-through across the team, with the participant\'s goals at the center.',
            },
            {
              id: 'prs-mc-26',
              question: 'In Indiana, the peer recovery credential that qualifies specialists for most agency peer positions is:',
              options: [
                'A state counseling license (LMHC)',
                'The Certified Recovery Peer Specialist (CRPS) credential, administered through ICAADA under the Division of Mental Health and Addiction',
                'A certificate from any online course with \'peer\' in the title',
                'A high school diploma alone',
              ],
              correctAnswer: 1,
              explanation: 'Indiana\'s Certified Recovery Peer Specialist (CRPS) credential is administered by ICAADA (Indiana Counselors Association on Alcohol and Drug Abuse) within the DMHA framework and is the standard credential employers look for.',
            },
            {
              id: 'prs-mc-27',
              question: 'Which resume approach is best for a peer specialist applicant?',
              options: [
                'Hide all lived experience — it should never be mentioned',
                'Present lived experience professionally as the qualifying strength it is, alongside training, volunteer peer work, and measurable service outcomes',
                'List every treatment episode in detail',
                'Use a generic resume with no mention of peer support',
              ],
              correctAnswer: 1,
              explanation: 'For peer roles, lived experience is a qualification. Present it professionally — training, supervised/volunteer experience, and outcomes — without clinical detail about one\'s own treatment history.',
            },
            {
              id: 'prs-mc-28',
              question: 'During an interview for a peer specialist position, you are asked how you would handle supporting someone whose recovery pathway differs from your own. The strongest answer:',
              options: [
                '\'I would share what worked for me until they come around.\'',
                '\'My job is to support their chosen pathway. I would listen, share experience only when helpful, and connect them to resources for the path they choose.\'',
                '\'I only work with people who follow my pathway.\'',
                '\'I would ask to be reassigned to a different participant.\'',
              ],
              correctAnswer: 1,
              explanation: 'Employers look for pathway respect and self-determination. The peer role supports the participant\'s chosen pathway, not the specialist\'s.',
            },
            {
              id: 'prs-mc-29',
              question: 'What does maintaining the CRPS credential typically require?',
              options: [
                'Nothing after the initial exam',
                'Renewal on schedule, documented continuing education, adherence to the code of ethics, and supervision requirements',
                'Paying a one-time lifetime fee',
                'Re-taking the full training every six months',
              ],
              correctAnswer: 1,
              explanation: 'Credential maintenance is ongoing: timely renewal, continuing education hours, ethical practice, and any required supervision.',
            },
            {
              id: 'prs-mc-30',
              question: 'What is the best reason to build a professional network as a peer specialist?',
              options: [
                'To find out confidential information about other agencies\' clients',
                'To know the community\'s resources, referral contacts, and training opportunities so participants get connected faster and your practice keeps growing',
                'To recruit participants away from other agencies',
                'Networking is not useful in peer work',
              ],
              correctAnswer: 1,
              explanation: 'A strong network is a participant resource: warm referrals, current resource knowledge, mentorship, and professional development.',
            },
            {
              id: 'prs-tf-31',
              question: 'Peer Recovery Specialists in Indiana provide services based on their lived experience of recovery.',
              options: [
                'True',
                'False',
              ],
              correctAnswer: 0,
              explanation: 'True. Lived experience — intentionally and appropriately shared — is the foundation of the peer role.',
            },
            {
              id: 'prs-tf-32',
              question: 'A peer specialist may share a participant\'s information with the participant\'s employer as long as the specialist believes it will help the participant keep their job.',
              options: [
                'True',
                'False',
              ],
              correctAnswer: 1,
              explanation: 'False. Disclosure requires the participant\'s written consent (release of information), regardless of good intentions; HIPAA and 42 CFR Part 2 protect this information.',
            },
            {
              id: 'prs-tf-33',
              question: 'Motivational interviewing means persuading the participant to accept the specialist\'s advice as quickly as possible.',
              options: [
                'True',
                'False',
              ],
              correctAnswer: 1,
              explanation: 'False. Motivational interviewing is a collaborative, evocative style that draws out the participant\'s own reasons for change rather than persuading or directing.',
            },
            {
              id: 'prs-tf-34',
              question: 'Indiana law makes peer specialists mandated reporters of suspected child abuse and neglect.',
              options: [
                'True',
                'False',
              ],
              correctAnswer: 0,
              explanation: 'True. Indiana requires all adults — including peer specialists — to report suspected child abuse or neglect to the DCS hotline or law enforcement.',
            },
            {
              id: 'prs-tf-35',
              question: 'Trauma-informed care includes giving participants choices and a sense of control during services.',
              options: [
                'True',
                'False',
              ],
              correctAnswer: 0,
              explanation: 'True. Empowerment, voice, and choice — together with safety and trustworthiness — are core trauma-informed principles.',
            },
            {
              id: 'prs-tf-36',
              question: 'It is acceptable to document personal opinions and labels about a participant in their progress notes, as long as the notes are honest.',
              options: [
                'True',
                'False',
              ],
              correctAnswer: 1,
              explanation: 'False. Documentation must be objective, factual, and behavior-based. Labels and opinions can harm the participant and do not meet professional standards.',
            },
            {
              id: 'prs-tf-37',
              question: 'A peer specialist\'s own wellness and self-care are part of professional competence, not a private extra.',
              options: [
                'True',
                'False',
              ],
              correctAnswer: 0,
              explanation: 'True. Maintaining one\'s own recovery and wellness protects participants, prevents burnout and boundary problems, and is an ethical expectation of the role.',
            },
            {
              id: 'prs-tf-38',
              question: 'Recovery is a single pathway, and peer specialists should guide every participant toward the same approach that worked for them.',
              options: [
                'True',
                'False',
              ],
              correctAnswer: 1,
              explanation: 'False. There are many pathways to recovery. Peer specialists support the participant\'s chosen pathway, even when it differs from their own.',
            },
          ],
        },
      ],
    },
  ],

  assessmentRules: [
    {
      assessmentType: 'module',
      scope: 'all',
      minQuestions: 8,
      maxQuestions: 15,
      passingThreshold: 0.7,
    },
    {
      assessmentType: 'final',
      scope: 'prs-career-exam',
      minQuestions: 50,
      maxQuestions: 75,
      passingThreshold: 0.8,
      distributionConstraints: {
        foundations: 0.2,
        ethics: 0.2,
        advocacy: 0.2,
        mentoring: 0.2,
        career_readiness: 0.2,
      },
    },
  ],
};
