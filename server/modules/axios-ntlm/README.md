# axios-ntlm (vendored)

Source of [axios-ntlm](https://github.com/Catbuttes/axios-ntlm) (MIT, see [LICENSE](LICENSE)),
copied from `src/` at commit `8e26acc`: the last commit before the repository was archived,
v1.4.7 plus unreleased fixes.

Local changes:

- `src/hash.js`: `calculateDES()` returns a `Buffer`, because des.js returns a plain array.
