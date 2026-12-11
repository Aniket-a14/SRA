/**
 * The sample document a new user can open before they have an AI key: a finished IEEE 830
 * specification for a small, familiar product. It is written once, by hand, and imported as is;
 * opening it never calls a model and never counts toward a plan's daily limit.
 *
 * The shape follows the ieee830 format spec (backend/src/formats/specs/ieee830.js). The tests in
 * tests/unit/sample_document.test.js hold it to that shape and to the platform's own
 * requirement-quality rules (lintRequirements, with SAMPLE_BRIEF as the stakeholder brief), so an
 * edit that breaks the viewer, invents a number the brief never gave, or reads vaguely fails there.
 */

export const SAMPLE_TITLE = 'Sample: Clinic Appointment Booking';

/** The notes a user might have pasted to get this document; shown as the document's input. */
export const SAMPLE_BRIEF = [
    'Sample brief: this document was written for you to explore SRA. No AI key was used.',
    '',
    'We run 3 small clinics with about 25 doctors, up to 10 at one clinic. Patients phone to book,',
    'and the front desk spends most mornings on calls. We want online booking that patients can use',
    'at any hour, without replacing the billing system we already have.',
    '',
    'Patients',
    '- Sign in with a one-time code by SMS. The code works for 10 minutes; lock after 5 wrong tries',
    '  for 15 minutes. English and Hindi.',
    '- Book, move and cancel online, up to 30 days ahead. Hold the chosen time for 5 minutes while',
    '  they confirm. Confirmations and changes reach them by SMS within 2 minutes.',
    '- Changes and cancellations online up to 2 hours before the visit; after that they call us.',
    '- At most 3 upcoming appointments per patient at one clinic. Up to 6 dependants per account',
    '  (children, parents).',
    '- Reminders 24 hours and 2 hours before. If the SMS fails, send an email. No messages at night',
    '  except the 2 hour reminder.',
    '- Waitlist when a day is full. Offer a freed slot within 1 minute, one person at a time, and',
    '  give each person 15 minutes to accept. Stop offering 2 hours before the slot.',
    '',
    'Clinic',
    '- Doctors set weekly hours (15, 20 or 30 minute appointments) and block time off. Changes apply',
    '  from the next day. Doctors see their own list for the next 7 days. The front desk books',
    '  walk-ins, checks people in and marks no-shows; its screen updates within 5 seconds of any change.',
    '- Staff sign in with a password and a second factor; sign them out after 15 minutes idle.',
    '- Completed visits go to our billing system within 5 minutes; keep retrying for 24 hours if it',
    '  is down, then tell the clinic manager.',
    '- No-shows are about 12%. We want them under 6% within 6 months. Anyone with 3 no-shows in',
    '  6 months books through the front desk only.',
    '- Managers want a report every Monday morning, a live view of today, and any date range up to',
    '  12 months, as a download too, ready within 30 seconds even for a full year.',
    '',
    'Service levels',
    '- Pages load in 2 seconds and a booking confirms in 3 seconds for 95% of requests, with 200',
    '  concurrent users. Booking is up 99.5% of each month; maintenance is announced 48 hours ahead.',
    '- Lose at most 15 minutes of data in a failure and be back within 4 hours. Back up daily and',
    '  keep backups 30 days.',
    '- 9 out of 10 first-time patients should finish a booking in under 2 minutes without help.',
    '- We are in India, so the DPDP Act applies and data stays in India. Answer a patient\'s request',
    '  for their data within 30 days. Keep appointment records and the staff access log for 3 years.'
].join('\n');

export const SAMPLE_DOCUMENT = {
    projectTitle: 'Clinic Appointment Booking',
    revisionHistory: [
        {
            version: '1.0',
            date: '2026-12-11',
            author: 'SRA sample',
            description: 'First complete version, written as an example of an IEEE 830 specification.'
        }
    ],
    introduction: {
        purpose: 'This document specifies the software requirements for the Clinic Appointment Booking system, release 1.0, for a group of 3 clinics. It covers patient accounts and dependants, online booking, rescheduling and cancellation, doctor schedules, the front desk day view and check-in, reminders, the waitlist, the hand-off of completed visits to the existing billing system, reports, clinic administration, and patients\' privacy rights. It is the agreed basis for design, build and acceptance testing. Billing, payments and medical records are out of scope.',
        documentConventions: 'Each functional requirement is a single "The system shall" statement that can be tested on its own. Each feature in section 4 states its priority (High, Medium or Low), which applies to all of its requirements. Times of day are in Indian Standard Time (IST, UTC+05:30). "Patient" means the account holder or the dependant being seen, as the context makes clear. Terms defined in the glossary (Appendix A) are used with that meaning throughout. Open questions are numbered TBD-1, TBD-2 and so on and listed in Appendix B.',
        intendedAudience: 'Developers should read sections 2, 3 and 4, then section 5. Testers should read sections 4 and 5, where every requirement is written to be checked. The clinic managers and the product owner should read sections 1, 2 and 4 to confirm the scope. The person responsible for data protection should read sections 4.12, 5.3 and 6. Appendix B holds the analysis models and the open questions.',
        productScope: 'Today patients book by phone, and the front desk spends most mornings answering calls. The system lets patients book, move and cancel appointments online at any hour, with reminders by SMS and email, which is expected to free front desk time and cut the no-show rate from about 12% to below 6% within 6 months of launch. Slots freed by cancellations are offered to a waitlist so that cancelled time is filled. Doctors keep their own hours and time off, managers see weekly and live figures, and each completed visit is passed to the clinics\' existing billing system, which the system does not replace.',
        references: [
            'IEEE Std 830-1998, IEEE Recommended Practice for Software Requirements Specifications.',
            'Digital Personal Data Protection Act, 2023 (India), and the rules made under it.',
            'Telecom Commercial Communications Customer Preference Regulations, TRAI (DLT registration of SMS senders and templates).',
            'Web Content Accessibility Guidelines (WCAG) 2.2, W3C Recommendation.',
            'RFC 5545, Internet Calendaring and Scheduling Core Object Specification (iCalendar).',
            'Clinic billing system API guide, version 4 (supplied by the clinic group).',
            'Clinic group front desk procedures, current edition (supplied by the clinic group).'
        ]
    },
    overallDescription: {
        productPerspective: 'Clinic Appointment Booking is a new, self-contained web application that replaces a paper diary and a shared spreadsheet at each clinic. It has a patient side, used from phones and computers, and a staff side, used from desktop browsers at the front desk, in consulting rooms and by managers. It depends on three outside services: an SMS gateway and an email service for messages, and the clinics\' existing billing system, which receives one record for each completed visit. It does not hold medical notes, prescriptions or payments; those stay in the systems the clinics already use. The context diagram in Appendix B (data flow diagram, level 0) shows these boundaries.',
        productFunctions: [
            'Patients sign in with a one-time code, manage their profile, language and dependants.',
            'Patients book an appointment with a chosen doctor, or the first available doctor, at a chosen clinic.',
            'Patients reschedule or cancel their own appointments up to a cut-off time.',
            'Doctors publish weekly working hours and block time off.',
            'Front desk staff run each clinic\'s day: book walk-ins and phone callers, check patients in, and mark no-shows.',
            'The system sends confirmations and reminders by SMS and email, in the patient\'s language.',
            'Patients join a waitlist for a full day and are offered freed slots in turn.',
            'Each completed visit is sent to the existing billing system.',
            'Clinic managers see live and weekly reports and manage staff, clinic hours and message wording.',
            'Patients download or delete their personal data, and every staff access to patient details is logged.'
        ],
        userClassesAndCharacteristics: [
            { userClass: 'Patient', characteristics: 'Books for themselves or for dependants, mostly from a phone. Ranges from teenagers to elderly people with little experience of apps; the booking flow must work without training, in English or Hindi.' },
            { userClass: 'Doctor', characteristics: 'Sets weekly hours and time off and views the day\'s list between consultations. Uses the system a few minutes a day on a desktop; values a clear list over features.' },
            { userClass: 'Front desk staff', characteristics: 'Books for walk-ins and phone callers, checks patients in and marks no-shows. The heaviest users, all day on a desktop; speed, keyboard shortcuts and the barcode scanner matter most.' },
            { userClass: 'Clinic manager', characteristics: 'Runs one clinic: reads reports, manages staff accounts, clinic hours and holidays, and handles escalations. Uses the system a few times a week.' },
            { userClass: 'Group administrator', characteristics: 'Manages settings that apply to all 3 clinics, such as message templates and the billing connection. One or two people; technically confident.' }
        ],
        operatingEnvironment: 'A web application served over HTTPS from a cloud region in India. Patient screens support the current and previous major versions of Chrome on Android and Safari on iOS, from 360 pixels wide, and the same desktop browsers as staff screens. Staff screens support the current and previous major versions of Chrome, Edge, Firefox and Safari on desktop, from 1280 pixels wide. No app needs to be installed. The front desk may use a standard USB barcode scanner that behaves as a keyboard.',
        designAndImplementationConstraints: [
            'Personal data shall be stored and processed only in data centres located in India.',
            'The system must connect to the existing billing system through its version 4 API and must not change any billing data.',
            'SMS messages must use a DLT-registered sender ID and DLT-approved templates, as TRAI regulations require; template wording therefore cannot be changed freely at run time.',
            'Patient-facing screens must meet WCAG 2.2 level AA.',
            'The first release supports English and Hindi; adding a language must not need a code change.',
            'Appointment length is fixed per doctor per clinic (15, 20 or 30 minutes) in this release.'
        ],
        userDocumentation: [
            'An online help page for patients, in English and Hindi, covering sign-in, booking, rescheduling, cancelling, dependants and the waitlist.',
            'A one-page quick guide for front desk staff, including keyboard shortcuts and the barcode scanner.',
            'A short guide for doctors on weekly hours and time off.',
            'An administrator guide for clinic managers and group administrators covering staff accounts, clinic hours and holidays, message templates, reports and data requests.'
        ],
        assumptionsAndDependencies: [
            'Each patient has a mobile number that can receive SMS; an email address is optional.',
            'Doctors keep their weekly hours and time off up to date in the system.',
            'The SMS gateway and the email service are available and accept messages over HTTPS.',
            'The billing system API stays available at version 4 for the life of release 1.0.',
            'Upcoming appointments in the current spreadsheet are accurate on the day of go-live.',
            'The clinic group registers its SMS sender ID and templates on the DLT platform before launch.'
        ]
    },
    externalInterfaceRequirements: {
        userInterfaces: 'Patients see a three-step booking flow (choose clinic and doctor, choose a time, confirm), and every step fits on a 360 pixel wide screen without horizontal scrolling. A "My appointments" page lists upcoming and past visits for the account holder and each dependant, with Reschedule and Cancel on each upcoming one. Staff see a day view per clinic with one column per doctor and one row per slot, where a slot can be booked, moved by drag and drop, checked in or marked as a no-show; the same actions are available from the keyboard. Every screen shows the patient\'s chosen language, all controls can be reached by keyboard, and every error message says what went wrong and how to fix it. Every patient booking screen states that the service is not for emergencies and shows the emergency number 112.',
        hardwareInterfaces: 'No special hardware is required. The front desk day view accepts input from a standard USB barcode scanner that types the appointment code printed or shown on a patient\'s confirmation, and opens that appointment ready to check in.',
        softwareInterfaces: 'Billing system: the system sends one record per completed visit (patient reference, dependant reference if any, doctor, clinic, date, start time, visit type) to the billing API version 4 over HTTPS and stores the reference the billing system returns. SMS gateway: the system sends DLT-approved templates through the gateway\'s HTTPS API and records the delivery status the gateway reports. Email service: the system sends confirmation, reminder and report emails through the service\'s HTTPS API. Calendar: confirmation emails carry an iCalendar (.ics) attachment that follows RFC 5545.',
        communicationsInterfaces: 'All traffic between browsers and the system, and between the system and outside services, uses HTTPS with TLS 1.2 or later. Emails include a plain-text part as well as HTML. SMS messages stay within one DLT template and include a short link to the appointment. Delivery reports from the SMS gateway arrive at a signed callback address.'
    },
    systemFeatures: [
        {
            name: 'Patient accounts and sign-in',
            description: 'Patients create an account with their mobile number and sign in with a one-time code, so there is no password to forget. Priority: High.',
            stimulusResponseSequences: [
                'A new patient enters a mobile number; the system sends a one-time code, and on the correct code creates the account and asks for name, date of birth and language.',
                'A returning patient enters their number and the code; the system signs them in to "My appointments".',
                'A patient enters a wrong code 5 times; the system locks sign-in for that number for 15 minutes and says when they can try again.'
            ],
            functionalRequirements: [
                'The system shall sign a patient in with a 6-digit one-time code sent by SMS to their registered mobile number.',
                'The system shall accept a one-time code for 10 minutes after it is sent, and only once.',
                'The system shall lock sign-in for a mobile number for 15 minutes after 5 wrong codes in a row.',
                'The system shall require a patient\'s name, date of birth, mobile number and language (English or Hindi) to create an account; email is optional.',
                'The system shall record the patient\'s consent to the privacy notice, with its version and the time, when the account is created.',
                'The system shall allow a patient to change their name, email address and language; a change of mobile number shall be confirmed with a code sent to the new number.',
                'The system shall show every patient screen and send every message in the language the patient chose.'
            ]
        },
        {
            name: 'Dependants',
            description: 'One account holder books for the people they look after, such as children or elderly parents, without each needing their own phone number. Priority: Medium.',
            stimulusResponseSequences: [
                'The account holder adds a dependant with name, date of birth and relationship; the system lists the dependant on "My appointments".',
                'The account holder books for a dependant; the system records the dependant as the person being seen and sends messages to the account holder.',
                'The account holder removes a dependant with upcoming appointments; the system asks whether to cancel them first.'
            ],
            functionalRequirements: [
                'The system shall allow an account holder to add up to 6 dependants, each with a name, date of birth and relationship.',
                'The system shall allow an account holder to book, reschedule and cancel appointments for each of their dependants.',
                'The system shall send all messages about a dependant\'s appointment to the account holder\'s mobile number and email address.',
                'The system shall show the dependant\'s name, not the account holder\'s, on the front desk day view and in the record sent to billing.',
                'The system shall count a dependant\'s appointments separately from the account holder\'s for the limit of 3 upcoming appointments per clinic.',
                'The system shall not remove a dependant who has upcoming appointments until those appointments are cancelled.'
            ]
        },
        {
            name: 'Online booking',
            description: 'Patients book an appointment with a chosen doctor, or the first available doctor, at a chosen clinic, without calling the front desk. Priority: High.',
            stimulusResponseSequences: [
                'The patient chooses a clinic and a doctor; the system shows that doctor\'s free slots for the next 30 days.',
                'The patient chooses "First available"; the system shows the earliest free slots across all doctors at that clinic.',
                'The patient picks a slot; the system holds it for 5 minutes and shows a countdown on the confirm step.',
                'The patient confirms; the system books the slot and sends a confirmation with an appointment code.',
                'Another patient took the slot first; the system says the slot is gone and shows the nearest free slots with the same doctor.'
            ],
            functionalRequirements: [
                'The system shall show each doctor\'s free slots for the next 30 days, calculated from the doctor\'s weekly hours, time off, clinic holidays and existing bookings.',
                'The system shall offer a "First available" choice that lists the earliest free slots across all doctors at the chosen clinic.',
                'The system shall hold a chosen slot for the patient for 5 minutes while they confirm, and release it if they do not confirm in that time.',
                'The system shall prevent two appointments from being booked in the same slot for the same doctor, including when two patients confirm at the same moment.',
                'The system shall refuse a booking that would give the patient more than 3 upcoming appointments at the same clinic, and say why.',
                'The system shall refuse online booking for a patient flagged for repeated no-shows and show the clinic\'s phone number instead.',
                'The system shall give each appointment a unique 8-character appointment code that can be read aloud and scanned as a barcode.',
                'The system shall send a booking confirmation by SMS within 2 minutes of booking, and by email with an iCalendar attachment when the patient has an email address.',
                'The system shall record for each appointment whether it was booked online by the patient or by a named member of staff.'
            ]
        },
        {
            name: 'Reschedule and cancel',
            description: 'Patients move or cancel their own appointments online, so that time they cannot use is freed for someone else. Priority: High.',
            stimulusResponseSequences: [
                'The patient opens an upcoming appointment and chooses "Reschedule"; the system shows free slots with the same doctor and moves the booking when the patient picks one.',
                'The patient chooses "Cancel" and confirms; the system cancels the appointment, frees the slot and sends a cancellation message.',
                'The patient tries to change an appointment less than 2 hours before it starts; the system explains that the clinic must be called and shows its number.'
            ],
            functionalRequirements: [
                'The system shall allow a patient to reschedule or cancel an appointment online up to 2 hours before its start time.',
                'The system shall keep the original slot booked until the new slot is confirmed when a patient reschedules, so a failed reschedule never loses the appointment.',
                'The system shall allow front desk staff to reschedule or cancel any appointment at any time, recording a reason chosen from a list.',
                'The system shall send a confirmation of each change or cancellation by SMS within 2 minutes.',
                'The system shall record who cancelled or moved each appointment, and when.',
                'The system shall offer a slot freed by a cancellation or a move to the waitlist within 1 minute.'
            ]
        },
        {
            name: 'Doctor schedules',
            description: 'Doctors publish the hours they work at each clinic and block time off, which is what decides the slots patients can book. Priority: High.',
            stimulusResponseSequences: [
                'A doctor sets weekly hours for a clinic; the system opens those hours for booking from the next day.',
                'A doctor blocks time off that overlaps booked appointments; the system blocks the time and lists the affected patients for the front desk.',
                'A clinic manager adds a clinic holiday; the system closes that day for all doctors at the clinic and lists any affected appointments.'
            ],
            functionalRequirements: [
                'The system shall allow a doctor to set weekly working hours for each clinic they work at, with an appointment length of 15, 20 or 30 minutes.',
                'The system shall apply a change to weekly hours from the next day, so that same-day bookings are never moved by a schedule change.',
                'The system shall allow a doctor, or a clinic manager on their behalf, to block time off for part of a day or for whole days.',
                'The system shall not offer blocked time, clinic holidays or hours outside the doctor\'s weekly hours for booking.',
                'The system shall list every booked appointment affected when time off or a holiday overlaps existing bookings, with each patient\'s name and mobile number, for the front desk to rebook.',
                'The system shall prevent a doctor\'s weekly hours at two clinics from overlapping.',
                'The system shall show each doctor their own appointments for today and the next 7 days.'
            ]
        },
        {
            name: 'Front desk day view and check-in',
            description: 'Front desk staff run each clinic\'s day from one screen: booking walk-ins and phone callers, checking patients in and recording no-shows. Priority: High.',
            stimulusResponseSequences: [
                'Front desk staff open the day view; the system shows one column per doctor and every appointment with its status.',
                'Staff book a phone caller into a free slot; the system books it like an online booking and sends the same confirmation.',
                'A patient shows their appointment code; staff scan it and the system opens the appointment ready to check in.',
                'An appointment\'s start time passes by 30 minutes without check-in; the system highlights it for staff to mark as a no-show or arrived.'
            ],
            functionalRequirements: [
                'The system shall show front desk staff a day view for their clinic with one column per doctor and each appointment\'s patient, time and status.',
                'The system shall allow front desk staff to book a walk-in or phone caller into any free slot, creating a patient account if the person has none.',
                'The system shall open an appointment when its appointment code is typed or scanned into the day view.',
                'The system shall allow front desk staff to mark an appointment as arrived, completed or no-show, recording the staff member and the time.',
                'The system shall highlight an appointment that has not been checked in 30 minutes after its start time.',
                'The system shall flag a patient for front-desk-only booking when they reach 3 no-shows within 6 months, and allow a clinic manager to clear the flag.',
                'The system shall refresh the day view within 5 seconds of a change made by another member of staff or by a patient online.',
                'The system shall provide keyboard shortcuts on the day view for book, check in, mark no-show and move to the next or previous day.'
            ]
        },
        {
            name: 'Reminders and messages',
            description: 'Patients get confirmations and reminders by SMS and email in their own language; reminders are the main way the clinics expect to reduce no-shows. Priority: High.',
            stimulusResponseSequences: [
                'An appointment is 24 hours away; the system sends a reminder with links to confirm, reschedule or cancel.',
                'An appointment is 2 hours away; the system sends a short final reminder.',
                'The SMS gateway reports that an SMS could not be delivered; the system sends the same message by email when an address exists.',
                'A reminder falls due during quiet hours; the system holds it until quiet hours end, unless it is the final reminder.'
            ],
            functionalRequirements: [
                'The system shall send a reminder 24 hours before each appointment and a second reminder 2 hours before it.',
                'The system shall include links to confirm, reschedule and cancel in the 24 hour reminder, each working without a separate sign-in for 24 hours.',
                'The system shall record "confirmed" on an appointment when the patient uses the confirm link.',
                'The system shall send a message by email when the SMS gateway reports that the SMS could not be delivered and the patient has an email address.',
                'The system shall not send a reminder for an appointment that has been cancelled or moved.',
                'The system shall hold messages, other than the 2 hour reminder, that fall due between 21:00 and 08:00 until 08:00.',
                'The system shall allow a patient to turn off email messages while keeping SMS messages on.',
                'The system shall record each message sent with its type, channel, time and the delivery status reported by the gateway or email service.'
            ]
        },
        {
            name: 'Waitlist',
            description: 'When a doctor\'s day is full, patients join a waitlist and are offered freed slots in the order they joined, so cancelled time is filled. Priority: Medium.',
            stimulusResponseSequences: [
                'A patient finds no free slot on a chosen day and chooses "Join waitlist"; the system adds them for that doctor and day.',
                'A slot is freed; the system offers it by SMS to the first patient on the waitlist, who has 15 minutes to accept.',
                'The offer is not accepted in 15 minutes; the system offers the slot to the next patient on the list.',
                'The slot is less than 2 hours away; the system stops offering it online and shows it to the front desk instead.'
            ],
            functionalRequirements: [
                'The system shall allow a patient to join the waitlist for a chosen doctor and day when that doctor has no free slot that day.',
                'The system shall offer a freed slot to waitlisted patients one at a time, in the order they joined.',
                'The system shall give each waitlisted patient 15 minutes to accept an offered slot before offering it to the next patient.',
                'The system shall book the slot for the first patient who accepts while the offer is open, and tell a patient who accepts after the offer closed that the slot has gone.',
                'The system shall stop offering a freed slot online 2 hours before its start time and show it to front desk staff instead.',
                'The system shall remove a patient from a waitlist when they book any appointment with that doctor on that day, or when the day has passed.',
                'The system shall show each patient their place on every waitlist they have joined.'
            ]
        },
        {
            name: 'Billing hand-off',
            description: 'Each completed visit is passed to the clinics\' existing billing system, so staff never type a visit twice. Priority: High.',
            stimulusResponseSequences: [
                'Staff mark an appointment as completed; the system sends a visit record to the billing system and stores the reference it returns.',
                'The billing system does not answer; the system retries and, after 24 hours without success, alerts the clinic manager.',
                'A manager opens the billing hand-off page; the system lists every visit not yet accepted by billing.'
            ],
            functionalRequirements: [
                'The system shall send a record of each completed visit to the billing system within 5 minutes of it being marked completed.',
                'The system shall retry a failed send with increasing intervals for up to 24 hours.',
                'The system shall alert the clinic manager by email when a visit record has not been accepted after 24 hours.',
                'The system shall send each visit record at most once, so a retry never creates a duplicate visit in billing.',
                'The system shall show clinic managers a list of visit records not yet accepted by billing, with the last error returned.',
                'The system shall not send a visit record for an appointment marked as cancelled or no-show.'
            ]
        },
        {
            name: 'Reports',
            description: 'Clinic managers see how appointments are used, so they can staff the front desk, follow up on no-shows and judge whether online booking is working. Priority: Medium.',
            stimulusResponseSequences: [
                'It is Monday at 07:00; the system emails each clinic manager the previous week\'s report.',
                'A manager opens "Today"; the system shows live counts of booked, arrived, completed and no-show appointments per doctor.',
                'A manager chooses a date range and downloads the report; the system produces a CSV file.'
            ],
            functionalRequirements: [
                'The system shall email each clinic manager, every Monday at 07:00, the previous week\'s bookings, cancellations, no-shows and waitlist fills per doctor.',
                'The system shall show a live "Today" view per clinic with the number of booked, arrived, completed and no-show appointments per doctor.',
                'The system shall show the no-show rate per doctor and per clinic for any chosen date range of up to 12 months.',
                'The system shall show the share of bookings made online and by front desk staff for the chosen date range.',
                'The system shall show the number of freed slots filled from the waitlist for the chosen date range.',
                'The system shall allow a clinic manager to download any report as a CSV file.',
                'The system shall show a clinic manager figures for their own clinic only, and a group administrator figures for all clinics.'
            ]
        },
        {
            name: 'Clinic administration',
            description: 'Clinic managers and group administrators keep the system in step with how the clinics run: staff, roles, hours, holidays and message wording. Priority: Medium.',
            stimulusResponseSequences: [
                'A clinic manager invites a new receptionist; the system sends an invitation and gives them the front desk role at that clinic.',
                'A member of staff leaves; the manager deactivates the account and the system signs it out everywhere.',
                'A group administrator edits the wording of the 24 hour reminder; the system uses the new wording for reminders sent from then on.'
            ],
            functionalRequirements: [
                'The system shall allow a clinic manager to invite staff to their clinic as doctor, front desk staff or clinic manager.',
                'The system shall allow a clinic manager to deactivate a staff account, ending its sessions at once, while keeping its history.',
                'The system shall require staff to sign in with a password of at least 12 characters and a second factor from an authenticator app.',
                'The system shall sign a staff member out after 15 minutes without activity.',
                'The system shall allow a clinic manager to set the clinic\'s opening hours, holidays and phone number.',
                'The system shall allow a group administrator to edit the wording of email messages and to choose among DLT-approved SMS templates.',
                'The system shall record every change to staff accounts, roles, clinic hours and message wording, with who made it and when.'
            ]
        },
        {
            name: 'Privacy and data requests',
            description: 'Patients can see, correct and delete their personal data, as the DPDP Act 2023 provides, and every staff access to it leaves a trace. Priority: High.',
            stimulusResponseSequences: [
                'A patient asks to download their data; the system prepares a file of their profile, dependants and appointments.',
                'A patient asks to delete their account; the system asks them to confirm, then deletes or anonymises their data.',
                'A member of staff opens a patient\'s details; the system logs who, when and what was viewed.'
            ],
            functionalRequirements: [
                'The system shall allow a patient to download their profile, dependants, appointments and message history as a file.',
                'The system shall allow a patient to request deletion of their account, and shall complete it within 30 days by deleting or anonymising their personal data.',
                'The system shall keep appointment records the clinics must keep by law after an account is deleted, with the patient\'s name and contact details removed.',
                'The system shall record every view or change of a patient\'s details by staff, with the staff member, time and action, and keep the record for 3 years.',
                'The system shall show a doctor only the appointments of patients booked with that doctor.',
                'The system shall allow a group administrator to export the access record for one patient when a patient asks who has viewed their data.'
            ]
        }
    ],
    nonFunctionalRequirements: {
        performanceRequirements: [
            'The system shall show a doctor\'s free slots within 2 seconds for 95% of requests, with 200 concurrent users.',
            'The system shall confirm a booking within 3 seconds for 95% of requests, with 200 concurrent users.',
            'The front desk day view shall load within 2 seconds for a clinic with 10 doctors.',
            'The system shall send booking confirmations, changes and cancellations to the SMS gateway within 2 minutes for every message.',
            'The system shall produce a report for a 12 month date range within 30 seconds.'
        ],
        safetyRequirements: [
            'The system shall show, on every patient booking screen, that it is not for emergencies, with the emergency number 112.',
            'The system shall never delete an appointment record; cancelled, completed and no-show appointments are kept with their status.',
            'The system shall show front desk staff the affected appointments before a doctor\'s time off or a clinic holiday is saved, so that no patient arrives to a closed clinic without being told.'
        ],
        securityRequirements: [
            'The system shall sign patients in with a one-time code and staff with a password and a second factor, as specified in sections 4.1 and 4.11.',
            'The system shall give each staff member access only to the clinics and actions of their role.',
            'The system shall encrypt personal data in transit with TLS 1.2 or later and at rest with AES-256.',
            'The system shall store one-time codes and staff passwords only as salted hashes.',
            'The system shall sign the links in reminder messages so that a link opens only the appointment it was sent for, and expire them after 24 hours.',
            'The system shall check the signature of every delivery report from the SMS gateway and reject unsigned reports.',
            'The system shall record every sign-in, failed sign-in and change of role, and keep the record for 3 years.',
            'The system shall pass an independent security test before launch with no open high or critical findings.'
        ],
        softwareQualityAttributes: [
            'Availability: the patient booking flow shall be available 99.5% of each calendar month, excluding planned maintenance announced 48 hours ahead and carried out between 23:00 and 05:00.',
            'Recoverability: after a failure the system shall lose at most 15 minutes of data and be working again within 4 hours.',
            'Backups: the system shall back up its data daily and keep each backup for 30 days, stored in India.',
            'Usability: 9 out of 10 first-time patients in a usability test shall complete a booking in under 2 minutes without help.',
            'Accessibility: patient screens shall meet WCAG 2.2 level AA, checked by an accessibility review before launch.',
            'Maintainability: email wording and the choice of SMS template shall be changeable by a group administrator without a code change.',
            'Localisation: adding a third language shall need only new text files, not a code change.'
        ],
        businessRules: [
            'An appointment can be changed online only up to 2 hours before it starts; after that the patient calls the clinic.',
            'A patient account can hold at most 3 upcoming appointments at the same clinic, counted separately for each dependant.',
            'A patient marked as a no-show 3 times within 6 months can book only through the front desk until a clinic manager clears the flag.',
            'A change to a doctor\'s weekly hours applies from the next day.',
            'A freed slot is offered online to the waitlist only until 2 hours before it starts.',
            'Patients can book up to 30 days ahead.',
            'Only completed visits are sent to billing; cancelled and no-show appointments are not.'
        ]
    },
    otherRequirements: [
        'Data retention: appointment records and the staff access record shall be kept for 3 years and then anonymised, unless the clinics must keep them longer by law.',
        'Data location: all personal data, backups included, shall stay in data centres in India.',
        'Internationalisation: all patient-facing screens and messages shall be available in English and Hindi, chosen by the patient.',
        'Data migration: before go-live, the system shall import doctors, clinics, weekly hours and upcoming appointments from the current spreadsheet once, and report every row it could not import.',
        'Legal: the privacy notice shown at sign-up shall be versioned, and a patient shall be asked to accept a new version before their next booking.',
        'Regulatory: SMS sender ID and templates shall be registered on the DLT platform before launch.'
    ],
    glossary: [
        { term: 'Account holder', definition: 'The patient who owns an account and books for themselves and their dependants.' },
        { term: 'Appointment', definition: 'A booked slot with one doctor at one clinic for one patient.' },
        { term: 'Appointment code', definition: 'An 8-character code that identifies one appointment and can be scanned as a barcode.' },
        { term: 'Clinic holiday', definition: 'A day a clinic is closed, set by its clinic manager, on which no slots are offered.' },
        { term: 'Dependant', definition: 'A person, such as a child or parent, whose appointments an account holder manages from their own account.' },
        { term: 'DLT', definition: 'The Distributed Ledger Technology platform on which Indian telecom rules require commercial SMS senders and templates to be registered.' },
        { term: 'DPDP Act', definition: 'India\'s Digital Personal Data Protection Act, 2023.' },
        { term: 'Front desk staff', definition: 'Clinic employees who book, check in and manage appointments on patients\' behalf.' },
        { term: 'Group administrator', definition: 'A person who manages settings shared by all 3 clinics, such as message wording and the billing connection.' },
        { term: 'IST', definition: 'Indian Standard Time, UTC+05:30.' },
        { term: 'No-show', definition: 'An appointment the patient did not attend and did not cancel.' },
        { term: 'One-time code', definition: 'A 6-digit code sent by SMS to sign a patient in, valid once for 10 minutes.' },
        { term: 'Quiet hours', definition: 'The period from 21:00 to 08:00 during which only the 2 hour reminder is sent.' },
        { term: 'Slot', definition: 'A period of a doctor\'s working hours equal to that doctor\'s appointment length.' },
        { term: 'Time off', definition: 'Time a doctor has blocked within their weekly hours, which is not offered for booking.' },
        { term: 'Visit record', definition: 'The record of one completed visit that the system sends to the billing system.' },
        { term: 'Waitlist', definition: 'An ordered list of patients waiting for a slot with a given doctor on a given day.' }
    ],
    appendices: {
        analysisModels: {
            flowchartDiagram: {
                caption: 'Patient online booking flow',
                syntaxExplanation: 'Mermaid flowchart from sign-in to confirmation, including the held slot, the booking limits and the waitlist path.',
                code: [
                    'flowchart LR',
                    '  A[Sign in with code] --> B[Choose clinic and doctor]',
                    '  B --> C{Free slot?}',
                    '  C -- No --> W[Join waitlist]',
                    '  C -- Yes --> D{Within limits?}',
                    '  D -- No --> X[Show reason and clinic phone]',
                    '  D -- Yes --> E[Hold slot 5 min]',
                    '  E --> F{Confirmed in time?}',
                    '  F -- No --> R[Release slot]',
                    '  F -- Yes --> G[Book and issue code]',
                    '  G --> H[Send SMS and email]'
                ].join('\n')
            },
            sequenceDiagram: {
                caption: 'Cancellation and waitlist offer',
                syntaxExplanation: 'Mermaid sequence of a cancellation freeing a slot that is offered to the first waitlisted patient, with the 15 minute acceptance window.',
                code: [
                    'sequenceDiagram',
                    '  participant P as Patient',
                    '  participant S as Booking system',
                    '  participant G as SMS gateway',
                    '  participant W as Waitlisted patient',
                    '  P->>S: Cancel appointment',
                    '  S->>G: Cancellation SMS',
                    '  S->>S: Free slot, find first on waitlist',
                    '  S->>G: Slot offer',
                    '  G->>W: Offer, 15 minutes to accept',
                    '  alt Accepted in time',
                    '    W->>S: Accept',
                    '    S->>G: Booking confirmation',
                    '  else No answer',
                    '    S->>S: Offer to next on waitlist',
                    '  end'
                ].join('\n')
            },
            entityRelationshipDiagram: {
                caption: 'Core data model',
                syntaxExplanation: 'Mermaid ER diagram of clinics, doctors, schedules, patients, dependants, appointments, the waitlist, messages and visit records.',
                code: [
                    'erDiagram',
                    '  CLINIC ||--o{ WEEKLY_HOURS : hosts',
                    '  DOCTOR ||--o{ WEEKLY_HOURS : works',
                    '  DOCTOR ||--o{ TIME_OFF : blocks',
                    '  CLINIC ||--o{ HOLIDAY : closes',
                    '  PATIENT ||--o{ DEPENDANT : manages',
                    '  PATIENT ||--o{ APPOINTMENT : books',
                    '  DOCTOR ||--o{ APPOINTMENT : sees',
                    '  CLINIC ||--o{ APPOINTMENT : at',
                    '  PATIENT ||--o{ WAITLIST_ENTRY : joins',
                    '  APPOINTMENT ||--o{ MESSAGE : triggers',
                    '  APPOINTMENT ||--o| VISIT_RECORD : produces',
                    '  APPOINTMENT {',
                    '    string code',
                    '    datetime startsAt',
                    '    string status',
                    '    string bookedBy',
                    '  }',
                    '  PATIENT {',
                    '    string mobile',
                    '    string language',
                    '    boolean frontDeskOnly',
                    '  }',
                    '  WAITLIST_ENTRY {',
                    '    date day',
                    '    int position',
                    '  }'
                ].join('\n')
            },
            dataFlowDiagram: {
                caption: 'Context and main processes',
                syntaxExplanation: 'Gane-Sarson data flow diagram: level 0 shows the system and the outside parties it exchanges data with; level 1 splits it into its main processes and data stores.',
                levels: [
                    {
                        level: 0,
                        title: 'Context',
                        direction: 'LR',
                        nodes: [
                            { id: 'patient', type: 'external_entity', label: 'Patient' },
                            { id: 'staff', type: 'external_entity', label: 'Clinic staff' },
                            { id: 'sms', type: 'external_entity', label: 'SMS gateway' },
                            { id: 'billing', type: 'external_entity', label: 'Billing system' },
                            { id: 'p0', type: 'process', label: 'Clinic Appointment Booking' }
                        ],
                        flows: [
                            { from: 'patient', to: 'p0', label: 'Bookings and changes' },
                            { from: 'p0', to: 'patient', label: 'Free slots and confirmations' },
                            { from: 'staff', to: 'p0', label: 'Hours, check-ins, no-shows' },
                            { from: 'p0', to: 'staff', label: 'Day view and reports' },
                            { from: 'p0', to: 'sms', label: 'Reminders and offers' },
                            { from: 'sms', to: 'p0', label: 'Delivery reports' },
                            { from: 'p0', to: 'billing', label: 'Visit records' }
                        ]
                    },
                    {
                        level: 1,
                        title: 'Main processes',
                        parentProcessId: 'p0',
                        direction: 'LR',
                        nodes: [
                            { id: 'patient', type: 'external_entity', label: 'Patient' },
                            { id: 'staff', type: 'external_entity', label: 'Clinic staff' },
                            { id: 'sms', type: 'external_entity', label: 'SMS gateway' },
                            { id: 'billing', type: 'external_entity', label: 'Billing system' },
                            { id: 'p1', type: 'process', label: '1 Manage schedules' },
                            { id: 'p2', type: 'process', label: '2 Book appointments' },
                            { id: 'p3', type: 'process', label: '3 Send messages' },
                            { id: 'p4', type: 'process', label: '4 Record visits' },
                            { id: 'd1', type: 'data_store', label: 'D1 Schedules' },
                            { id: 'd2', type: 'data_store', label: 'D2 Appointments' },
                            { id: 'd3', type: 'data_store', label: 'D3 Waitlist' }
                        ],
                        flows: [
                            { from: 'staff', to: 'p1', label: 'Weekly hours, time off' },
                            { from: 'p1', to: 'd1', label: 'Schedule changes' },
                            { from: 'd1', to: 'p2', label: 'Open hours' },
                            { from: 'patient', to: 'p2', label: 'Booking request' },
                            { from: 'p2', to: 'd2', label: 'New appointment' },
                            { from: 'p2', to: 'd3', label: 'Waitlist entry' },
                            { from: 'd2', to: 'p3', label: 'Due reminders' },
                            { from: 'd3', to: 'p3', label: 'Next in line' },
                            { from: 'p3', to: 'sms', label: 'Messages' },
                            { from: 'staff', to: 'p4', label: 'Check-in, completed' },
                            { from: 'p4', to: 'd2', label: 'Status updates' },
                            { from: 'p4', to: 'billing', label: 'Visit records' }
                        ]
                    }
                ]
            },
            additionalDiagrams: [
                {
                    type: 'stateDiagram-v2',
                    title: 'Appointment lifecycle',
                    appliesTo: 'Front desk day view and check-in',
                    rationale: 'An appointment moves through a fixed set of statuses, and each status decides which actions, reminders and billing records apply.',
                    syntaxExplanation: 'Mermaid stateDiagram-v2 of appointment statuses.',
                    caption: 'Appointment statuses',
                    code: [
                        'stateDiagram-v2',
                        '  [*] --> Booked',
                        '  Booked --> Confirmed: patient uses confirm link',
                        '  Booked --> Cancelled: patient or staff cancels',
                        '  Confirmed --> Cancelled: patient or staff cancels',
                        '  Booked --> Arrived: checked in',
                        '  Confirmed --> Arrived: checked in',
                        '  Booked --> NoShow: not attended',
                        '  Confirmed --> NoShow: not attended',
                        '  Arrived --> Completed: visit done',
                        '  Completed --> [*]: visit record sent to billing',
                        '  Cancelled --> [*]',
                        '  NoShow --> [*]'
                    ].join('\n')
                },
                {
                    type: 'C4Context',
                    title: 'System context',
                    appliesTo: 'Overall description',
                    rationale: 'Shows who uses the system and which outside systems it depends on, which bounds the scope of release 1.0.',
                    syntaxExplanation: 'Mermaid C4Context diagram with people, the system and external systems.',
                    caption: 'Users and connected systems',
                    code: [
                        'C4Context',
                        '  title Clinic Appointment Booking, system context',
                        '  Person(patient, "Patient", "Books for self and dependants")',
                        '  Person(staff, "Clinic staff", "Doctors, front desk, managers")',
                        '  System(booking, "Clinic Appointment Booking", "Web application")',
                        '  System_Ext(sms, "SMS gateway", "DLT-registered messages")',
                        '  System_Ext(email, "Email service", "Confirmations and reports")',
                        '  System_Ext(billing, "Billing system", "Existing, API version 4")',
                        '  Rel(patient, booking, "Books and manages appointments")',
                        '  Rel(staff, booking, "Runs schedules and the day")',
                        '  Rel(booking, sms, "Sends reminders")',
                        '  Rel(booking, email, "Sends emails")',
                        '  Rel(booking, billing, "Sends visit records")'
                    ].join('\n')
                },
                {
                    type: 'journey',
                    title: 'Patient journey',
                    appliesTo: 'Online booking',
                    rationale: 'Follows one patient from booking to the visit, showing where reminders and the confirm link are meant to prevent a no-show.',
                    syntaxExplanation: 'Mermaid journey diagram with a satisfaction score per step.',
                    caption: 'From booking to visit',
                    code: [
                        'journey',
                        '  title Patient books and attends',
                        '  section Book',
                        '    Sign in with code: 4: Patient',
                        '    Choose doctor and time: 4: Patient',
                        '    Get confirmation: 5: Patient',
                        '  section Before the visit',
                        '    Day-before reminder: 4: Patient',
                        '    Tap confirm link: 5: Patient',
                        '  section Visit',
                        '    Scan code at front desk: 5: Patient, Front desk',
                        '    See the doctor: 5: Patient, Doctor'
                    ].join('\n')
                }
            ]
        },
        tbdList: [
            'TBD-1: Whether the clinics charge a fee for repeated no-shows, which would need the billing system.',
            'TBD-2: The SMS gateway provider, chosen after DLT template approval.',
            'TBD-3: Whether doctors may have different appointment lengths for new and returning patients in a later release.',
            'TBD-4: Which legal retention periods apply to appointment records beyond the 3 years stated here.',
            'TBD-5: Whether the 2 hour reminder should also be sent by email.'
        ]
    }
};
