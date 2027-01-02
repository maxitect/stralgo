# Several households

stralgo is for one household that runs it for itself. This page is for a server that takes in a few more. It is off unless you turn it on, and with one household nothing here is needed.

## What it is for

People you know, who want rows of their own and do not run a server: each household has its own people, Stremio account, answers and rows, in your country or another. There is room for about six. You pay for what their AI features cost, up to a limit for each. There is no open registration, and no hosted version is planned.

## Who can read what

- **A household** sees nothing of another, and no page tells it that another exists.
- **Whoever runs the server** can read what every household keeps there, in the database and in its dumps. Each household is told so before it connects anything.
- **The system admin's pages** show a household's name, the outcome of its jobs, what it cost, and how well each way of recommending did there. They show no title, answer or name of a viewer.

## Turning it on

Add this line to `deploy/.env`, then apply it:

```
SEVERAL_HOUSEHOLDS=true
```

```sh
docker compose -f deploy/compose.yaml up -d
```

The value is `true` or `false`, and nothing or an empty value means `false`. Any other word stops the start. While it is off, `job system-admin` and `job household add` refuse, and the pages of a system admin and of an invitation do not exist.

It cannot be off where it is in use. With a second household, a system admin, an open link for one or an open invitation, `app` and `scheduler` do not start, and the log says what was found. **If your server has any of these from a version before this setting, add the line before you update.**

The commands below leave out the override file. If you have one, name both files, as in [Settings for your machine](../deploy/README.md#settings-for-your-machine).

## A system admin

A system admin is a second account, in no household. It has the households and their limits, the shared jobs, the backups, the state of the keys, the language and the categories, and sees how well each way of recommending did in each household. It sees no title, answer or name of any household, yours included. Once your household has its admin, this prints a link, once:

```sh
docker compose -f deploy/compose.yaml run --rm app job system-admin
```

Put the server's address in the place of `<this server>`, open the link on a phone within 7 days, and choose a user name of its own and a password. Its pages are at `https://<host>/system`, and no page of your household links to them: keep a bookmark. They are made for a desk and work on a phone. You sign in to either at `/sign-in`, and one browser can hold both sign-ins. The one to the system lasts 30 days. If you are still signed in to your household after that, `/system` is an empty page: open `/sign-in` and sign in as the system admin. From then on your own admin's pages say _Set for the whole server_ where those things were. Run again, the command replaces the link, or asks for a new password once the account exists.

To take the account away, which gives your admin everything back as it stands then, and deletes the results:

```sh
docker compose -f deploy/compose.yaml run --rm app job system-admin --remove
```

It is refused while there is more than one household, or an invitation to one is open. `system-admin --remove` works with the setting off too, and the other uses of the command do not. On a PostgreSQL whose user may not create a role, `job migrate` says what to run first. To hand in a backtest, run `pnpm backtest --household <id> --share` where the code and the database are.

## Several households

1. Make yourself [a system admin](#a-system-admin), once.
2. On its page _Households_, choose _Invite a household_. Give it a name, its country and its limit in dollars a month, and send the link. It works once, for 7 days, and can be taken back until it is used.
3. Whoever opens the link chooses a user name and a password and is that household's admin. The pages lead them on: what is kept and who can read it, who watches, connecting their Stremio, and the address of their addon, shown once. Their jobs start when Stremio is connected.

The household has the country you gave it, as its region and its one release region, and its admin can change both under _Settings_. Films come into its rows when they are out at home there. It has your language, because titles are stored in one.

A version before the one that brought this does not start while the region or the release regions of a household differ from yours, and its log says which regions. Before going back, make them the same under each household's _Settings_.

**Leaving.** Its admin can download a copy of its data and delete the household, under _More_, _Settings_. You can remove it on the page _Households_, with its name and your password: tell its people first. Either way everything of theirs is deleted at once, and titles stay in the catalogue. The [weekly dumps](../deploy/README.md#backups) hold the household until the last of the 8 is replaced. Delete copies of them that you keep elsewhere yourself.

**By hand.** A command makes a household too, once yours has its admin. It asks for a password for that admin, and shows the address of their addon once, which holds its token: send it to nobody else. They see the page on what is kept when they first sign in. With `--region FR` it is in another country than yours.

```sh
docker compose -f deploy/compose.yaml run --rm app job household add \
  --name 'The others' --viewer alex=Alex --viewer sam=Sam --timezone Europe/London --admin others
# What each cost this month, and its limit
docker compose -f deploy/compose.yaml run --rm app job household list
# What the weekly picks and the dossiers of household 2 may cost in a month, in dollars. $25 to begin with, 0 for none
docker compose -f deploy/compose.yaml run --rm app job household limit 2 10
# A new address for its addon. The old one stops working at once
docker compose -f deploy/compose.yaml run --rm app job household token 2
# A job by hand for household 2, and not for yours
docker compose -f deploy/compose.yaml run --rm scheduler job rebuild --household 2
```

## After a restored dump

[Restoring a weekly dump](../deploy/README.md#restore-a-weekly-dump) brings back the households that were there when it was made. If it holds more than one, a system admin, or an open link or invitation, `SEVERAL_HOUSEHOLDS=true` has to be set, or `app` does not start and its log says what was found. Add the line and run `up -d` again. Then, on the system admin's page _Households_, at once:

- **A household that left since** is there again, with its key to Stremio, and its jobs run. Remove it again.
- **An invitation that was used or taken back since** is there again, if its 7 days are not over. Take it back.
- **A household that joined after the dump was made** is gone, and has to be invited again.

## Going back to one household

Leave `SEVERAL_HOUSEHOLDS=true` in place until step 3: the system admin's pages are there only with it. If you took it out already and `app` does not start, put it back and run `docker compose -f deploy/compose.yaml up -d` first.

1. On the page _Households_, take back every open invitation and remove every household but yours. Tell their people first: they can download a copy of their data before. Where households were made by hand and there is no system admin, [make one](#a-system-admin) first, or let each household's admin delete it under _Settings_.
2. Take the system admin away, which gives your admin everything back:

```sh
docker compose -f deploy/compose.yaml run --rm app job system-admin --remove
```

3. Remove the line `SEVERAL_HOUSEHOLDS=true` from `deploy/.env`, and run `docker compose -f deploy/compose.yaml up -d`.

`job household list` shows which households are left, also with the setting off.
