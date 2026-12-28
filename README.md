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

The [maxcraig112.github.io](https://github.com/maxcraig112/maxcraig112.github.io) deploy workflow clones this repo,
copies `web/` into the site at `/games/colour-wars/`, and deploys `relay/` with wrangler. Pushing a change under
`web/` or `relay/` to main starts that deploy (`.github/workflows/deploy-site.yml`, which needs the
`SITE_DEPLOY_TOKEN` secret).
The relay's hostname (`colour-wars-relay.maxcraig.me`) is managed by Terraform in that repo's `infra/`.

## How to play

- On your first turn, place a tile with 3 dots on any empty cell.
- After that, add a dot to one of your own cells each turn.
- A cell with 4 dots bursts, sending a dot to each orthogonal neighbour and turning it your colour. Bursts chain.
- Wipe every other player off the board to win.

Settings (tick any combination; none is the classic game): **Obstacles** adds blocked tiles. **Fuse** gives each
of your 3s a 5% chance to burst by itself at the start of your turn. **Decay** gives each of your 1s a 5% chance to
fade away at the start of your turn. **Powerups** may appear on empty tiles (5% chance a turn): own the tile to keep the
powerup, then click it in the panel on the right on any of your turns (you still get your move). Free 1 places a 1
on an empty tile you pick, Skip makes the next player miss a turn, Vanish removes another player's tile of your
choice, and the rare Detonate bursts a random 3 of another player in your colour.
