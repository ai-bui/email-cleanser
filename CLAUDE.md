# email-cleanser

A phone-first Next.js 15 app that sorts a Gmail inbox with labels. **It must never delete or trash mail.** Mail you
don't want gets a "To Delete" label and you delete it yourself in Gmail.

## Commands
- `npm run dev`, `npm run build`, `npm test`, `npm run typecheck`, `npm run lint` (run the last three before saying done).

## Layout
- `src/lib/gmail.ts`: the only door to Gmail. `assertSafe` allow-lists each request; tests in `tests/gmail.test.ts`
  prove delete and trash are refused. Add new Gmail calls there, with a test.
- `src/lib/google.ts` sign-in; `src/server/` session cookie (iron-session) and API helpers; `src/app/api/` routes;
  `src/app/ui/` the client app.
- Look: a spruce forest. Fraunces for headings and big numbers (`.serif`), Instrument Sans for the rest; colors in
  `globals.css`. `art.tsx` draws the forest (`Scene`: noon on Mail, sunset on Labels and sign-in, night with an
  aurora on Label) and the trail `Blaze` that marks a category, colored by its name so it matches on every tab.
  Tabs run Mail, Labels (scan and pick), Apply (preview, apply, undo). Say "label" for what the app suggests and applies; "category" means only Gmail's own tabs (Promotions, Updates, and so on). Keep on-screen copy short.

## Plan
1. Sign-in, safe wrapper, inbox list with filters (done).
   Phase 2 scan and categories, one category per email (done). Phase 3 labeling is built: Label tab, undo, To Delete. "Review" is a search (every email with no Cleanser label), never a label.
2. Categories screen and "Scan Sample" proposing categories from sender, Gmail categories, and unsubscribe headers. After a scan, Claude (Haiku, `src/app/api/scan/group`) groups company senders into broad labels from their domain and display name, and reads repeated subject patterns of company mail (numbers blanked, `patternsOf` in `src/lib/group.ts`) to find short-lived kinds and senders to keep for To Delete; never bodies or anything from personal addresses. To Delete is made of rows (promotions plus each short-lived kind) that can be switched off. Without Claude, suggestions stay one per sender and To Delete is promotions only.
3. Rules, "Label Now" with preview and Undo, "To Review" and "To Delete" labels, all nested under one parent label.
4. Later: Gmail filters for new mail.
Scopes are `gmail.modify` (never the full-access scope) and the optional `gmail.settings.basic`, for filters that label new mail. Writes are only batchModify of `Label_` ids (ours, or yours when you tap Remove on the Apply tab) making labels under `Cleanser/`, and deleting labels under `Cleanser/` (never yours); the wrapper refuses system labels such as TRASH, SPAM, and INBOX. A filter may only match a search and add one of our labels (no forwarding, archiving, or trash), and only filters the app made are ever removed.
Just the owner and one friend use it (Google "Testing" mode, so sign-in expires weekly). Friend has about 9k emails.

## How I like to work
Build in phases and stop after each so I can test on my phone. Commit and push only when I say so. Button and heading
text in Title Case, Oxford comma, comments in plain English saying why.
