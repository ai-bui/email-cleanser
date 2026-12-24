// Ready-made categories that match on words, with no AI. Each opens in the rule editor so it can be previewed and
// changed before it's kept. Gmail does the matching, so no email text comes to this app.
import type { CustomDef } from './customRule.ts';

type Pack = Omit<CustomDef, 'id'> & { about: string };

const from = (value: string) => ({ field: 'from' as const, value });
const subject = (value: string) => ({ field: 'subject' as const, value });
const text = (value: string) => ({ field: 'text' as const, value });

export const PACKS: Pack[] = [
  {
    name: 'Money',
    about: 'Banks, cards, payments, and statements',
    mode: 'any',
    conds: [from('chase.com'), from('bankofamerica.com'), from('wellsfargo.com'), from('capitalone.com'), from('paypal.com'), from('venmo.com'), subject('statement'), subject('direct deposit')],
  },
  {
    name: 'Travel',
    about: 'Flights, hotels, and bookings',
    mode: 'any',
    conds: [subject('flight'), subject('itinerary'), subject('boarding pass'), subject('reservation'), subject('booking'), from('airbnb.com'), from('booking.com')],
  },
  {
    name: 'Shipping',
    about: 'Packages and deliveries',
    mode: 'any',
    conds: [subject('shipped'), subject('out for delivery'), subject('delivered'), text('tracking number'), from('ups.com'), from('fedex.com'), from('usps.com')],
  },
  {
    name: 'Jobs',
    about: 'Applications, recruiters, and interviews',
    mode: 'any',
    conds: [subject('application'), subject('interview'), subject('recruiter'), subject('job alert'), from('linkedin.com'), from('indeed.com')],
  },
  {
    name: 'Events',
    about: 'Invitations, tickets, and webinars',
    mode: 'any',
    conds: [subject('invitation'), subject('rsvp'), subject('webinar'), subject('tickets'), subject('calendar'), from('eventbrite.com')],
  },
  {
    name: 'Accounts',
    about: 'Sign-ins, passwords, and security alerts',
    mode: 'any',
    conds: [subject('verification code'), subject('password'), subject('security alert'), subject('sign-in'), subject('verify your')],
  },
];
