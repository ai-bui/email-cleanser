// Tries the Claude key on this machine: sends a made-up list of company senders and subject patterns through the same
// call the app makes after a scan, then prints the groups, the senders to keep, and the short-lived kinds. Costs a fraction of a cent. Reads ANTHROPIC_API_KEY from .env.local.
import { groupSenders, MODEL } from '../src/server/groupSenders.ts';
import type { Pattern, Sender } from '../src/lib/group.ts';

try {
  process.loadEnvFile('.env.local');
} catch {
  // No .env.local, so the key has to come from the shell instead.
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.error('No ANTHROPIC_API_KEY. Add it to .env.local (see .env.example), then run this again.');
  process.exit(1);
}

const senders: Sender[] = [
  ['homedepot.com', 'The Home Depot', 42], ['lowes.com', "Lowe's", 31], ['menards.com', 'Menards', 18], ['acehardware.com', 'Ace Hardware', 9],
  ['amazon.com', 'Amazon.com', 120], ['target.com', 'Target', 40], ['walmart.com', 'Walmart', 22], ['costco.com', 'Costco', 12],
  ['chase.com', 'Chase', 35], ['capitalone.com', 'Capital One', 20], ['venmo.com', 'Venmo', 15], ['paypal.com', 'PayPal', 14],
  ['netflix.com', 'Netflix', 8], ['spotify.com', 'Spotify', 10], ['hulu.com', 'Hulu', 6],
  ['united.com', 'United Airlines', 11], ['delta.com', 'Delta', 7], ['airbnb.com', 'Airbnb', 9], ['marriott.com', 'Marriott Bonvoy', 5],
  ['doordash.com', 'DoorDash', 25], ['ubereats.com', 'Uber Eats', 13], ['chipotle.com', 'Chipotle', 6],
  ['linkedin.com', 'LinkedIn', 30], ['github.com', 'GitHub', 19], ['umich.edu', 'University of Michigan', 27],
].map(([domain, name, count]) => ({ domain, name, count }) as Sender);

const patterns: Pattern[] = [
  ['your verification code is #', 'chase.com', 6], ['your amazon order has shipped', 'amazon.com', 14], ['out for delivery', 'amazon.com', 9],
  ['your statement is ready', 'chase.com', 8], ['new sign in to your account', 'github.com', 5], ['you appeared in # searches this week', 'linkedin.com', 7],
  ['flash sale ends tonight', 'target.com', 6], ['your receipt from doordash', 'doordash.com', 10], ['your payment is due', 'capitalone.com', 4],
].map(([text, domain, count]) => ({ text, domain, count }) as Pattern);

const began = Date.now();
try {
  const { groups, keep, kinds } = await groupSenders(senders, patterns);
  console.log(`Worked. ${MODEL} answered in ${((Date.now() - began) / 1000).toFixed(1)}s with ${groups.length} groups:\n`);
  for (const g of groups) console.log(`  ${g.name}: ${g.domains.join(', ')}`);
  const placed = new Set(groups.flatMap((g) => g.domains));
  const left = senders.filter((s) => !placed.has(s.domain)).map((s) => s.domain);
  if (left.length) console.log(`\n  Not grouped (they stay one label each): ${left.join(', ')}`);
  console.log(`\nKept out of To Delete: ${keep.join(', ') || 'none'}`);
  console.log('\nShort-lived:');
  for (const k of kinds) console.log(`  ${k.name}: ${k.patterns.join(' | ')}`);
} catch (e) {
  console.error('Failed:', e instanceof Error ? e.message : e);
  process.exit(1);
}
