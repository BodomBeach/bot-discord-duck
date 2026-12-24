# Project Context

## Purpose
Discord bot for Duck-parapente (paragliding club) managing member licensing, channel archival, and automated server maintenance.

## Tech Stack
- TypeScript (ES2022, NodeNext modules, strict mode off)
- Node.js with Discord.js v14
- SQLite3 database
- Puppeteer, Axios
- Docker deployment

## Project Conventions

### Code Style
- ES modules with `.js` imports (even for `.ts` files)
- camelCase naming
- French for user messages
- Console logging for events

### Architecture Patterns
- Event-driven: auto-load from `src/events/`
- Commands: `create()` + `invoke()` pattern in `src/events/commands/`
- Jobs in `src/jobs/`, utils in `src/utils/`
- Custom types in `src/types/index.ts`
- SQLite with promise wrappers

### Testing Strategy
Manual testing, no framework currently.

### Git Workflow
- Main: `master`, Dev: `dev`
- Simple descriptive commits

## Domain Context
- **Categories**: Sorties, Événements, Compétitions
- **Archives**: Max 50 channels per folder, auto-numbered
- **Channel naming**: `jour-mois-label` format for outings
- **Roles**: Yearly "Licencié YYYY" with inherited permissions
- **License verification**: FFVL API validates club memberships
- **Jobs**: Stats (10min), channel archival (hourly), cleanup at 495 channels (hourly), licence role mirror N→N+1 from 1 Sept (daily + startup), licence renewal check Jan–Aug (one FFVL call per 10min)

## Important Constraints
- Discord 500 channel limit (cleanup at 495)
- FFVL API returns: -1=bad request (malformed number or missing `stru`), 0=invalid, 1=valid for year N or N+1 (ambiguous), 2=valid for N and N+1 (early renewal, confirmed Dec 2026). Overlapping years during renewal mean 1 does not prove a current-year licence
- Date format required for auto-archival
- Required intents: Guilds, GuildMembers, MessageContent, GuildMessages

## External Dependencies
- FFVL API: `https://data.ffvl.fr/php/verif_lic_adh.php`
- Env vars: `GUILD_ID`, `BOT_TOKEN`, `STRUCTURE_ID`, `ROLE_LICENCIE_PREFIX`, `CHANNEL_GUIDE_DISCORD`

## Planning Workflow
- Use the superpowers skills (brainstorming, then writing-plans) for new features and changes
- Design docs go in `docs/superpowers/specs/`, handoffs for deferred work in `docs/handoffs/`
