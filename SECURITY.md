# Security

stralgo holds a household's watch history, answers and the key to its Stremio account. A privacy fault counts as a security fault here.

## Reporting

Report it in private: open the repository's **Security** tab and choose [**Report a vulnerability**](https://github.com/maxitect/stralgo/security/advisories/new). You need a GitHub account, and only the maintainer sees the report. If the button is missing, open an issue that says only that you have something to report in private, with no detail.

Say which version you run (_More_, _About_), what you did and what happened. Leave out your own addon address, token, keys and watch history. If the report cannot do without a token or a key, replace it on your instance first ([rotate the addon token](deploy/README.md#rotate-the-addon-token)).

One person maintains stralgo in their spare time. Expect a first answer within a week or two, and no reward in money.

## What counts

- A way to the pages or the API without signing in, or to what an account may not see.
- One household of an instance seeing anything of another.
- A token, key, password or watch history in a log, an error, a page or a request where it does not belong.
- Something sent to a service that the [README](README.md#what-leaves-your-machine) does not name.

Two things are known and by design. Whoever has the address of an addon can read its rows, because Stremio sends no credentials. And whoever runs the server can read its database.

## Versions

Only the latest release gets fixes. Update first ([`deploy/README.md`](deploy/README.md#updating)) and see whether the fault is still there.
