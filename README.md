# Watched until Trakt

Write what you watched and where you stopped to get a file that [Trakt](https://trakt.tv) can import.

**[Open the page](https://mikirobert.github.io/watched-until-trakt/)**

[![A list of shows and movies on the left and what it found on the right](screenshot.png)](https://mikirobert.github.io/watched-until-trakt/)

There is no account, no server and no API key. The page also works when you download it and open `index.html`.

## How it works

1. Write one show or movie per line and press **Look them up**.
2. Check what it found and download `trakt-import.json`.
3. Import the file on Trakt under [Settings > Data > JSON File](https://app.trakt.tv/settings/data?source=trakt-json).

> [!WARNING]
> Every date is written as unknown. Trakt replaces the date of anything that is already in your history, so leave that out of your list.

## Ways to write it

| Line | What you get |
| :--- | :--- |
| `Fleabag` | Every aired episode |
| `Lost until S3E10` | Everything from the first episode to that one |
| `Breaking Bad S1, S2 until E6` | All of season 1 and the first six episodes of season 2 |
| `Friends S1-3` | Seasons 1 to 3 |
| `The Wire S1E1-4, E6` | Only those five episodes |
| `The Office (2001) S1` | Season 1 of the show that started in 2001 |
| `Titanic (1997)` | The movie that came out in 1997 |

`till`, `up to`, `to`, `season 2 episode 6` and `ep 6` work as well. Specials are only added when you write `S0`.

## Don't write

| Instead of | Write |
| :--- | :--- |
| ~~Mr. Robot first season~~ | `Mr. Robot S1` |
| ~~The Wire S1 half~~ | `The Wire S1 until E6` |
| ~~Lost until E10~~ | `Lost until S1E10` |
| ~~Lost S1, Fargo S2~~ | One line for each show |

A line that is unclear is left out of the file and the page says why. When a show and a movie share a name it waits until you pick one. When several shows share a name it takes the first one and shows a list so you can change it.

## Good to know

- **Season numbers can differ.** Episodes come from Cinemeta and a few shows are split differently on Trakt. Long-running anime is the usual case, so check those after the import.
- **It never touches your accounts.** The page only creates a file and writes nothing to Trakt or Stremio.
- **Your list stays in your browser.** Only the titles are sent to Cinemeta to look them up.

## Development

There is no build step and there are no dependencies. `parse.js` reads the lines and builds the file. `app.js` runs the page.

```
node --test
```

## License

[MIT](LICENSE). This is an independent project with no connection to Trakt or Stremio.
