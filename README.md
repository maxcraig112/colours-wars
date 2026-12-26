# colours-wars

![Colour Wars](web/preview.png)

Hosted version of "2 Player Games" Colour Wars, with online multiplayer and extra game modes. Play it at
[maxcraig.me/games/colour-wars](https://maxcraig.me/games/colour-wars/).

## Layout

- `web/`: the browser game. Plain JavaScript modules, so there is nothing to compile.
- `relay/`: a Cloudflare Worker and Durable Object that relays moves between online players.

## Run locally

Serve `web/` with any static file server and open it:

```sh
npx serve web
```

For online play, run the relay too and point the game at it:

```sh
cd relay
npm install
npx wrangler dev
# then open the game with ?relay=ws://localhost:8787
```

## Deploying

This repo has no deploy pipeline of its own. The [maxcraig112.github.io](https://github.com/maxcraig112/maxcraig112.github.io)
deploy workflow clones it, copies `web/` into the site at `/games/colour-wars/`, and deploys `relay/` with wrangler.
The relay's hostname (`colour-wars-relay.maxcraig.me`) is managed by Terraform in that repo's `infra/`.

## How to play

- On your first turn, place a tile with 3 dots on any empty cell.
- After that, add a dot to one of your own cells each turn.
- A cell with 4 dots bursts, sending a dot to each orthogonal neighbour and turning it your colour. Bursts chain.
- Wipe every other player off the board to win.
