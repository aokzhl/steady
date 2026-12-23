// The tests run without the parts of `Intl` that Hermes on a phone does not have, so that nothing of the
// package needs them.
const inHermes = ['Collator', 'DateTimeFormat', 'NumberFormat', 'getCanonicalLocales']
for (const name of Object.getOwnPropertyNames(Intl))
  if (!inHermes.includes(name)) Reflect.deleteProperty(Intl, name)
