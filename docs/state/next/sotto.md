Sotto 16 and 17 (ADR 0086): mail, calendar and Claude sessions from the iPhone. The base is merged (#443). What is left is the phone's side on top of slice 14. Kickoff D in `docs/ideas/2026-12-23-sotto-mvp-plan.md`, already running in its own session.

It builds on slice 14's phone client: `PhoneRow`, `PhoneRun`, `PhoneCall` and `PhoneDirection` in the core, `MacLine.swift` as the only file that opens a connection. Today `PhoneDirection` refuses a mail, calendar or Claude ask on the phone, on purpose. That refusal is what slices 16 and 17 replace.
