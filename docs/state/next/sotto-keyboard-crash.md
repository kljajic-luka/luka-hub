iOS crashes Sotto's keyboard in the simulator when it opens in another app for the second time. It is as old as slice 13. Find out whether an iPhone does it too, and whether Sotto can avoid it. Medium effort.

How to see it: `node apps/sotto/ios/sim.mjs` with `--only` for `test01` to `test09` of `PhoneUITests`, in that order. `test09` fails every time with "Critical process SottoKeyboard crashed", on the code of slice 13 (#442) and of slice 14 alike. `test08` and `test09` alone, after a fresh install of the app, pass (four of four).

What is known: the exception comes from `ExtensionFoundation`, in `_beginRequestWithExtensionItems`, on its own queue. No frame of Sotto's is in the report. The difference seems to be `test07`, which opens the keyboard in Contacts the first time. That is a guess and not tested.

Done when the cause is named, and either Sotto avoids it or `test09` says why it can not. What happens to a take he is speaking at that moment is not tested either.
