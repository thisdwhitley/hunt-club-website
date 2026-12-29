# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Caswell County Yacht Club** - A hunting club management system for a 3-member club on 100 acres in North Carolina.

**Tech Stack:**
- Next.js 15 (App Router) + React 19
- Supabase (authentication + PostgreSQL database)
- Tailwind CSS 4 with custom hunting club theme
- Podman for containerized development
- Deployment: Vercel (main → staging, production → live site)

## Essential Commands

### Development
```bash
# Start development server (primary command)
# IMPORTANT: On macOS, must run from /Users path (see note below)
cd /Users/daniel/GIT/hunt-club-website
podman run -it --rm --name hunt-club-dev -p 3000:3000 -v $(pwd):/app:Z -v /app/node_modules --env-file .env.local hunt-club-dev

# Build and check
npm run build              # Production build
npm run lint               # Run ESLint
npm run lint:fix           # Fix ESLint issues
npm run type-check         # TypeScript type checking
npm run build:safe         # Lint + type-check + build
```

**⚠️ macOS Podman Path Requirement:**
Podman on macOS runs in a VM that only has access to paths under `/Users` by default. If you access the repo via symlinks or alternate paths (e.g., `/depot/git/...` or `/System/Volumes/Data/...`), podman volume mounts will fail with "no such file or directory".

**Always run podman commands from:** `/Users/daniel/GIT/hunt-club-website`

### Database Management
```bash
# Export database schema (run after any schema changes in Supabase)
npm run db:export

# Test database connection
npm run db:test

# Commit database changes (export + git add + commit + push)
npm run db:commit
```

**CRITICAL: When to sync database**
- ✅ After making schema changes in Supabase dashboard
- ✅ After modifying tables, columns, policies, or functions
- ✅ Before implementing features that depend on new schema
- ❌ NOT needed for frontend-only changes

### Cuddeback Camera Sync
```bash
npm run cuddeback:sync     # Sync Cuddeback cameras
npm run cuddeback:test     # Test sync in debug mode
```

## MCP Servers

MCP servers are configured per machine, so check with `claude mcp list` (or `/mcp`) at the start of a session. Don't assume both are present. Since 2026-11-18 the workbench (code-server, now on the NUC) has both the GitHub and the Supabase MCP. Where the Supabase MCP is missing, use the service-key Node scripts (see `scripts/history/load-history.js` for the pattern) or `npm run db:*` instead.

### GitHub MCP

Gives Claude direct access to the GitHub API — issues, PRs, commits, branches, and more.

**Setup:** GitHub's hosted server, added at user scope with a fine-grained personal access token (Issues and Pull requests: read/write; Contents: read):
```bash
claude mcp add --transport http --scope user github https://api.githubcopilot.com/mcp/ \
  --header "Authorization: Bearer <token>"
```
If tools fail with "Bad credentials", the token has expired. Create a new one and re-run the command after `claude mcp remove github -s user`. The old `@modelcontextprotocol/server-github` package is deprecated, so don't reinstall it. Git push/pull uses SSH keys and doesn't depend on this token.

**Example prompts:**
```
"Show me all open issues on this repo"
"What PRs have been merged in the last two weeks?"
"Create a PR from my current branch targeting main"
"Summarize the changes in PR #42"
"What's the diff between main and production?"
"List branches that haven't been merged"
```

**Useful for:**
- Reviewing PR status without leaving the terminal
- Filing issues directly from Claude Code
- Cross-referencing commits with feature work

### Supabase MCP

Gives Claude direct access to your Supabase project — tables, queries, schema inspection, RLS policies, and more. Uses your account-level access token.

**Setup (workbench):** Supabase's hosted server, user scope, limited to this project and read-only, signed in with OAuth (no token stored):
```bash
claude mcp add --transport http --scope user supabase \
  "https://mcp.supabase.com/mcp?project_ref=gmwrrdkuaqqpjponksnv&read_only=true"
```
Then `claude`, `/mcp`, select supabase, Authenticate. Ask Daniel before dropping `read_only=true`.

**Example prompts:**
```
"Show me all tables in the database"
"What are the RLS policies on camera_deployments?"
"Run: SELECT * FROM camera_hardware WHERE active = true"
"What indexes exist on hunt_logs?"
"Show me the foreign key relationships for camera_deployments"
"How many active deployments are there this season?"
```

**Useful for:**
- Exploring schema without running `npm run db:export`
- Running ad-hoc queries during debugging
- Verifying RLS policies are set up correctly
- Checking data directly while building features

**Note:** The Supabase MCP operates with your account-level token, not project-scoped keys — it has broad access. Treat it like the Supabase dashboard.

## Code Architecture

See `PROJECT_CONTEXT.md` for directory structure and full project background.

### Supabase Integration Patterns

**Client-side (use in Client Components):**
```typescript
import { createClient } from '@/lib/supabase/client'

// In component
const supabase = createClient()
const { data, error } = await supabase.from('table_name').select()
```

**Server-side (use in Server Components, API routes, Server Actions):**
```typescript
import { createServerSupabaseClient } from '@/lib/supabase/server'

// In async server component or action
const supabase = await createServerSupabaseClient()
const { data, error } = await supabase.from('table_name').select()
```

**Which client to use for new service files:**
- **Reference / slow-changing data** (season calendar, hardware lists): always use `createServerSupabaseClient`. These service functions live in `src/lib/[feature]/index.ts` with no `'use client'` directive and are called from Server Components or Server Actions only.
- **User-interactive / filtered data** (cameras list, hunts list): reads use the browser client in `database.ts`; mutations use Server Actions in `src/app/actions/[domain].ts` with the server client. Fully migrated for cameras, hunts, and stands (#151, #152 complete).
- **Never** create a module-level singleton `const supabase = createClient()` in new service files — create the client inside each function or accept it as a parameter (#151 complete).

**Season service — `src/lib/seasons/index.ts`:**
The canonical example of the server-side service pattern. All functions use `createServerSupabaseClient`. Key functions:
- `getCurrentSeason(species, date?)` — active season row or null (null = between seasons)
- `getNextSeasonOpener(species, after?)` — next upcoming opener with `is_estimated` flag
- `getSeasonForDate(huntDate, species)` — which season a specific hunt date falls in
- `getSeasonType / getSeasonYear` — convenience wrappers over `getSeasonForDate`

All queries use `zone = 'central' OR zone IS NULL` — central NC zone for deer, statewide for turkey. Date parameters must use `parseDBDate()` not `new Date(dbString)` to avoid the UTC-midnight timezone trap.

**Server Actions — bridging client components to server-side services:**

When a Client Component needs to call a server-side service function (e.g. `getSeasonType`, `getCurrentSeason`), create a thin Server Action wrapper in `src/app/actions/`.

**Location:** `src/app/actions/season.ts` — the canonical example.

```typescript
// src/app/actions/season.ts
'use server'

import { getSeasonType } from '@/lib/seasons'
import type { SeasonType } from '@/types/database'

export async function lookupSeasonType(
  huntDate: string,
  species: 'deer' | 'turkey' = 'deer'
): Promise<SeasonType | null> {
  return getSeasonType(huntDate, species)
}
```

**Usage in a Client Component:**
```typescript
import { lookupSeasonType } from '@/app/actions/season'

// In a useEffect or event handler:
lookupSeasonType(huntDate, 'deer').then(seasonType => {
  setValue('hunting_season', seasonType ?? '')
})
```

**Rules:**
- Add new actions to the relevant file in `src/app/actions/` (group by domain: `season.ts`, not one file per function)
- Keep actions thin — just call the service function and return. No business logic in actions.
- Return `null` on error rather than throwing, so client components can handle gracefully
- Use this pattern instead of API routes for simple server→client data fetches

**Server Actions for mutations (`src/app/actions/cameras.ts` — canonical example):**

All create/update/delete operations live in domain-scoped actions files, NOT in the service/database layer. Each mutation:
1. Uses `createServerSupabaseClient` (not the browser `createClient`)
2. Calls `revalidatePath('/management/[domain]')` after a successful write
3. Returns the same `CAPIResponse` shape as before so hooks and components don't change signature

```typescript
// src/app/actions/cameras.ts
'use server'

import { revalidatePath } from 'next/cache'
import { createServerSupabaseClient } from '@/lib/supabase/server'

export async function createCameraDeployment(data: CameraDeploymentFormData) {
  const supabase = await createServerSupabaseClient()
  const { data: newDeployment, error } = await supabase
    .from('camera_deployments').insert([data]).select().single()
  if (error) return { success: false, error: error.message }
  revalidatePath('/management/cameras')
  return { success: true, data: newDeployment }
}
```

**Read vs. mutation split:**
- **Reads (SELECT)** stay in `src/lib/[domain]/database.ts` using the browser client — called from hooks
- **Mutations (INSERT/UPDATE/DELETE/RPC)** live in `src/app/actions/[domain].ts` — called from hooks and components
- **Cached reference data** lives in `src/lib/[domain]/server.ts` — server-only, wrapped with `unstable_cache`
- Hooks import reads from `database.ts`, mutations from `@/app/actions/[domain]`, and cached reference data via thin Server Action wrappers in the same actions file
- This split is complete for cameras and seasons

**Caching — slow-changing reference data:**

Use `cache()` from React for per-request deduplication (data that changes daily at most, uses the cookie-based server client):
```typescript
import { cache } from 'react'
export const getCurrentSeason = cache(async (species: SeasonSpecies) => { ... })
```

Use `unstable_cache` from Next.js for cross-request caching (data that changes only on admin action):
```typescript
import { unstable_cache } from 'next/cache'
export const getSeasonsByYear = unstable_cache(
  async (year: number) => { ... },  // must use createServiceSupabaseClient(), NOT createServerSupabaseClient()
  ['seasons-by-year'],
  { revalidate: 3600, tags: ['season-calendar'] }
)
```

**`createServiceSupabaseClient()` is required inside `unstable_cache`** — the cache function runs outside the request context so `cookies()` is unavailable. All three relevant tables (`season_calendar`, `camera_hardware`, `camera_deployments`) require `authenticated` role via RLS, so the anonymous key alone is insufficient. The service client in `src/lib/supabase/server.ts` uses `SUPABASE_SERVICE_ROLE_KEY`. Never use this client for user-specific or mutable operations.

**Cache invalidation — add `revalidateTag` to every mutation that could affect cached data.** For `camera-hardware` this means: `createCameraHardware`, `updateCameraHardware`, `softDeleteCameraHardware`, `hardDeleteCameraHardware`, `createCameraDeployment`, `updateCameraDeployment`, `deactivateCameraDeployment`, `deactivateAllActiveDeployments`, `importDeployments`. For `season-calendar`: any future CRUD on `season_calendar` (coming in #147).

**Authentication (use `useAuth` hook):**
```typescript
import { useAuth } from '@/hooks/useAuth'

function Component() {
  const { user, loading, signOut } = useAuth()
  // user is User | null, loading is boolean
}
```

### Centralized Icon System

**IMPORTANT: Always use the centralized icon registry instead of importing from `lucide-react` directly.**

**Location:** `src/lib/shared/icons/`

**Why:** Type-safe icon names, consistent imports across the app, semantic naming (e.g., 'target' for hunting, 'stands' for stand management).

**Usage Pattern:**
```typescript
// ✅ CORRECT - Use the icon registry
import { getIcon } from '@/lib/shared/icons'

function MyComponent() {
  const TargetIcon = getIcon('target')
  const EditIcon = getIcon('edit')

  return (
    <>
      <TargetIcon className="w-5 h-5" />
      <EditIcon className="w-4 h-4 text-burnt-orange" />
    </>
  )
}

// ❌ WRONG - Don't import from lucide-react directly
import { Target, Edit } from 'lucide-react'
```

**Adding New Icons:**
If you need an icon that doesn't exist in the registry:
1. Add it to `src/lib/shared/icons/types.ts` in the `IconName` type
2. Import it in `src/lib/shared/icons/index.ts`
3. Add it to the `ICONS` registry object
4. Add it to the appropriate category

### Navigation Configuration

Navigation is centralized in `src/lib/navigation/navigation-config.ts`:
- All navigation items are defined in `navigationItems` array
- User menu items in `userMenuItems` array
- Brand configuration in `brandConfig`
- Theme colors in `navigationTheme`

To add a new navigation item, edit this config file rather than modifying the Navigation component directly.

### Database Schema

See `supabase/schema.sql` for the authoritative schema and `docs/database/migrations.md` for change history.

**Before proposing any schema change, always verify the current schema first.** The exported file in the repo can be stale.

**Step 1 — Refresh and verify the schema:**
Ask the user to run:
```bash
npm run db:export
```
Then read `supabase/schema.sql` to understand what currently exists.

**Step 2 — Propose changes:**
Show the exact SQL to run in the Supabase SQL editor and explain what it does. Do not write any code yet.

**Step 3 — Wait for confirmation:**
Ask the user to apply the SQL in the Supabase dashboard and confirm it succeeded.

**Step 4 — Refresh again:**
Ask the user to run `npm run db:export` again, then proceed with code changes.

**Never write code that assumes a schema change has been applied until the user explicitly confirms it.**

**After schema changes:**
1. Make changes in Supabase dashboard
2. Run `npm run db:export`
3. Document in `docs/database/migrations.md`
4. Commit: `git add supabase/ docs/ && git commit -m "db: description"`

## Design System

### Color Palette

The app uses a hunting club theme with earth tones:

**Primary Colors:**
- `bg-olive-green` (#566E3D) - Navigation, primary brand
- `bg-burnt-orange` (#FA7921) - CTAs, accents
- `bg-bright-orange` (#FE9920) - Success states
- `bg-muted-gold` (#B9A44C) - Secondary actions, warnings
- `bg-dark-teal` (#0C4767) - Professional accents

**Secondary Colors:**
- `bg-forest-shadow` (#2D3E1F) - Dark text, borders
- `bg-weathered-wood` (#8B7355) - Secondary text
- `bg-morning-mist` (#E8E6E0) - Light backgrounds
- `bg-clay-earth` (#A0653A) - Errors, warnings
- `bg-pine-needle` (#4A5D32) - Hover states
- `bg-sunset-amber` (#D4A574) - Highlights

**Semantic Mappings:**
- `bg-primary` → olive-green
- `bg-secondary` → muted-gold
- `bg-accent` → burnt-orange
- `bg-success` → bright-orange
- `bg-warning` → muted-gold
- `bg-destructive` → clay-earth

**Custom Utilities:**
- `.club-shadow`, `.club-shadow-lg`, `.club-shadow-xl` - Olive-tinted shadows
- `bg-hunt-gradient` - Olive to pine needle gradient
- `bg-autumn-gradient` - Burnt to bright orange gradient
- `bg-earth-gradient` - Weathered wood to clay earth gradient

**Component Patterns:**
- Navigation: `bg-olive-green text-white`
- Primary buttons: `bg-burnt-orange text-white hover:bg-clay-earth`
- Secondary buttons: `bg-muted-gold text-forest-shadow hover:bg-sunset-amber`
- Cards: `bg-white border border-gray-200 rounded-club shadow-club`

See `DESIGN_SYSTEM.md` for complete color specifications.

## Development Workflows

See `WORKFLOW.md` for complete git workflows, database procedures, and container troubleshooting.

### Production Deployment Workflow

**CRITICAL: This project uses a two-branch deployment strategy.**

- **`main` branch** → Deployed to staging/preview for development and testing
- **`production` branch** → Deployed to live public site (what users see)

**When a feature is ready for production:**
```bash
# 1. Ensure feature is merged to main and tested
git checkout main
git pull origin main

# 2. Test thoroughly on staging deployment
# Verify all functionality works as expected

# 3. Merge main into production for live deployment
git checkout production
git pull origin production
git merge main

# 4. Push to deploy to live site
git push origin production

# 5. Switch back to main for continued development
git checkout main
```

**Important Notes:**
- The public site ONLY deploys from the `production` branch
- Always test features in `main` (staging) before merging to `production`
- Never commit directly to `production` - always merge from `main`
- Keep `production` stable and ready for public use at all times

## Important Notes

### Zero-Error Policy (ESLint + TypeScript)

**Goal:** Keep `npm run lint` and `npm run type-check` at zero errors at all times. Vercel is configured to enforce both — any error will fail the build.

**Before pushing any commit:**
```bash
npm run build:safe   # lint + type-check + build — all must pass
```

**Rules:**
- Do not introduce new `any` types — use proper interfaces or `unknown` + type guard
- Do not leave unused imports or variables — delete them (or prefix with `_` only for intentional API-contract params per the ESLint convention below)
- Do not add `// eslint-disable` comments to silence errors — fix the underlying issue
- If a type error seems hard to fix cleanly, ask rather than suppressing it

**Vercel strictness:** The lint/type cleanup plan (phases 1–8) is now complete. The Vercel bypasses ("Ignore ESLint errors", "Ignore TypeScript errors") should be removed — any error will now block deployment. Keep the build clean.

**DB type → form type cast pattern:**
`HuntWithDetails` (DB shape) has `string | null` fields where `Partial<HuntFormData>` (form shape) expects `string | undefined`. The structural gap is too wide to bridge with spreads. Use:
```typescript
hunt={editingHunt as unknown as Partial<HuntFormData> | undefined}
```
The form's internal `|| ''` fallbacks handle nulls safely at runtime. Don't try to map every field — the cast is intentional here.

### Date and Timezone Handling

**🚨 CRITICAL: Database date timezone issue**

**The Problem:** Database date strings in `YYYY-MM-DD` format are interpreted as UTC by JavaScript's `Date` constructor, causing dates to display as the **previous day** in Eastern timezone.

Example:
```javascript
// ❌ WRONG - "2025-08-01" displays as "2025-07-31" in Eastern time
const badDate = new Date("2025-08-01")
```

**The Solution:** ALWAYS use the date utilities from `src/lib/utils/date.ts`:

```typescript
import { parseDBDate, formatDate, formatForDB } from '@/lib/utils/date'

// ✅ CORRECT - Parse database dates in local timezone
const date = parseDBDate("2025-08-01") // Correctly shows Aug 1

// ✅ Display dates properly
const display = formatDate(dateString, { style: 'short' })

// ✅ Format for HTML date inputs
const inputValue = formatDateForInput(dateString)

// ✅ Format for database storage
const dbDate = formatForDB(new Date())
```

**Key Utilities:**
- `parseDBDate(dateString)` - Parse database dates in local timezone
- `formatDate(dateString, options)` - Display dates with various styles
- `formatHuntDate(dateString)` - Hunt-specific formatting (Today, Yesterday, etc.)
- `formatDateForInput(date)` - Format for HTML `<input type="date">`
- `formatForDB(date)` - Format for database storage (YYYY-MM-DD)
- `isToday(dateString)` - Check if date is today
- `isValidHuntDate(dateString)` - Validate hunt dates (not in future)

**Never use:**
- ❌ `new Date(dbDateString)` for YYYY-MM-DD strings
- ❌ Manual date string parsing
- ❌ Direct `.toLocaleDateString()` without timezone handling

**Why this matters:**
Hunt dates, camera deployment dates, and maintenance dates will all display incorrectly (off by one day) if you don't use these utilities.

### Security
- Never commit `.env.local` - it contains database credentials
- All database operations use scripts that load environment variables securely
- Database password is only in `.env.local`, never in git

### Mobile-First Design
- All components should be responsive and mobile-first
- Navigation is always visible (not hamburger menu)
- Test layouts at multiple breakpoints (xs, sm, md, lg, xl, 2xl, 3xl)

### State Management
- React hooks for local state
- Supabase for server state and real-time subscriptions
- No external state management library (Redux, Zustand, etc.)

### Feature Flags
- Unfinished features use "Coming Soon" pattern
- Authentication-aware UI (public vs member views)

### ESLint — Intentionally Unused Parameters
The `eslint.config.mjs` is configured to ignore `_`-prefixed names for `no-unused-vars`. Use this for parameters that are part of a public API or callback contract but not yet used internally:

```typescript
// ✅ OK — prop exists on the interface, callers can pass it, body doesn't use it yet
function StandCard({ onNavigate: _onNavigate, ...rest }: StandCardProps) { ... }

// ✅ OK — hook parameter is part of the public signature but not yet implemented
export function useStands(_initialFilters?: StandFilters) { ... }

// ❌ Wrong — don't use _ to silence warnings on genuinely dead local variables; delete those instead
const _unusedResult = someFunction()
```

**⚠️ Cleanup risk — always verify JSX before removing destructured variables:**
When removing a variable from a hook destructuring (e.g. `const { alerts } = useAlerts()` instead of `const { alerts, loading } = useAlerts()`), search for the removed name in JSX before saving. TypeScript and ESLint will not catch this — it only fails at runtime during static page generation on Vercel.

## Common Patterns

### Creating a New Page
1. Create page in `src/app/[route]/page.tsx`
2. Add to navigation config if needed (`src/lib/navigation/navigation-config.ts`)
3. Use consistent layout with Navigation component
4. Follow mobile-first responsive patterns
5. Use semantic color classes from design system

### Adding a Database Table
1. Apply migration via Supabase MCP (`apply_migration`) or dashboard SQL editor
2. Run `npm run db:export`
3. Document in `docs/database/migrations.md`
4. Run `npm run db:sync` — this exports the schema AND regenerates `src/types/database.ts` in one step. The script preserves the hand-maintained utility aliases below the `// UTILITY TYPE ALIASES` delimiter. Then add a utility alias for any new table (e.g. `export type FooBar = Database["public"]["Tables"]["foo_bars"]["Row"]`).
   - Views appear in `Database["public"]["Views"]`, not `Tables` — reference them accordingly.
   - New nullable fields may require `?? 0` / `?? ''` guards at usage sites — run `npm run type-check` after regenerating.
5. Create service functions in `src/lib/[feature]/` directory
6. Create custom hook if needed in `src/hooks/`
7. Commit schema changes before implementing UI

### Working with Cards (V2 System)
**IMPORTANT:** Use the V2 card components for all new development:
- `StandCardV2` — `src/components/stands/StandCardV2.tsx`
- `HuntCardV2` — `src/components/hunt-logging/HuntCardV2.tsx`
- `CameraCardV2` — `src/components/cameras/CameraCardV2.tsx`

**Three Display Modes:** All cards support `mode` prop:
- `'full'` - Complete card with all details
- `'compact'` - Mini card for grids
- `'list'` - Table row for list views

**Architecture: Composable, not Universal**
Hunts, Stands, and Cameras have genuinely different content — do not try to force shared inner components. What IS shared and must be consistent:
- `BaseCard` wrapper (`src/components/shared/cards/BaseCard.tsx`) — use for all cards
- Action button colors — identical across every card type, no exceptions:
  - View: `text-dark-teal hover:bg-dark-teal/10`
  - Edit: `text-olive-green hover:bg-olive-green/10`
  - Delete: `text-clay-earth hover:bg-clay-earth/10`
- Icon sizing: Full/Compact → `p-2 rounded-lg` size `24` · List → `p-1 rounded` size `16`

**Color Management — HUNTING_COLORS constant**
Each card component must define a `HUNTING_COLORS` constant at the top of the file with named hex values. Never mix hardcoded hex values and Tailwind color names for the same color within a component.

```typescript
const HUNTING_COLORS = {
  oliveGreen: '#566E3D',
  burntOrange: '#FA7921',
  brightOrange: '#FE9920',
  mutedGold: '#B9A44C',
  darkTeal: '#0C4767',
  forestShadow: '#2D3E1F',
  weatheredWood: '#8B7355',
  morningMist: '#E8E6E0',
  clayEarth: '#A0653A',
}
```

**Inactive / undeployed state**
Every card must handle inactive items visually — never display an inactive item identically to an active one. Use muted opacity and a visible "Not Deployed" or "Inactive" badge. Management pages default to showing **active items only**; inactive items require the user to explicitly toggle a filter.

See `docs/refactoring/CARD_SYSTEM_V2_FINAL.md` for full implementation reference.

### Camera Data Model
The camera system is split into two separate concepts — never conflate them:

- **`camera_hardware`** — the physical device. Persists forever. Fields: `device_id`, `brand`, `model`, `battery_type`, `condition`, `active`, `cuddeback_name`.
- **`camera_deployments`** — where the device is deployed this season. Seasonal. Fields: `hardware_id` (FK), `location_name`, `latitude`, `longitude`, `season_year`, `has_solar_panel`, `solar_panel_id`, `active`.
- **`camera_status_reports`** — automated daily status from sync. Fields: `battery_status`, `signal_level`, `sd_images_count`, `cuddeback_last_checkin_at`, `is_check_in_stale`, etc.

When a camera is pulled from the field, its **deployment** is deactivated (`active=false`) — the hardware record is untouched. Historical deployments are preserved for every season.

**Camera display name:** Always prefer `camera.hardware.cuddeback_name` over `camera.deployment?.location_name` when rendering camera names in cards or lists. The sync script overwrites `cuddeback_name` each run (Title Case) from the Cuddeback Health tab — it is the authoritative short name that matches the physical label on the device.

**MIA / stale check-in:** `is_check_in_stale` is set `true` by the sync script when `cuddeback_last_checkin_at` is more than 2 days ago (threshold: `STALE_THRESHOLD_DAYS` constant in `scripts/sync-cuddeback-cameras.js`). Only active deployments are ever written. Cards use this flag to show the MIA chip, left-border + tint treatment, and an alert message inside the Report Data box. Do not alert on inactive cameras.

**Canonical "has alerts" definition:** A camera has an alert if any of these are true: `latest_report?.needs_attention || latest_report?.is_check_in_stale || deployment?.is_missing`. This definition lives in `getCameraAlerts()` (`src/lib/cameras/database.ts`) and must be kept in sync with the `has_alerts` filter logic in `useCameras` (`src/lib/cameras/hooks.ts`) and the DB-layer filter in `getCameraDeployments` (`src/lib/cameras/database.ts`). Never add a new alert condition to one place without updating all three.

**Cuddeback sync — active-only rule:** The sync script fetches `camera_deployments` with `active = true` before processing. Any Cuddeback camera number with no matching active deployment is skipped entirely — no DB writes for inactive or unknown devices.

**`BaseCard` background colors:** Pass alert background colors via the `style` prop (`style={{ backgroundColor: 'rgba(...)' }}`), not via Tailwind `className`. `getModeStyles()` sets `bg-white` which wins over any class-based background due to Tailwind stylesheet ordering. Inline styles always override class-based styles.

### Cameras Management Page — UX Defaults

**File:** `src/app/management/cameras/page.tsx`

These defaults are intentional — do not change them without good reason:

- **Default filter:** Active deployments only (`status: 'active'`). Inactive cameras require the user to explicitly open filters and change Status.
- **Default sort:** Device ID (`device_id`), ascending.
- **Filter panel:** Starts collapsed. Toggled by the "Filters" button in the toolbar; expands inline within the same card.
- **`DEFAULT_FILTERS` constant:** Used for initialization, reset (`clearFilters`), and computing the active-filter count badge. Always update this constant if a new filter is added — never hardcode default values in multiple places.

**Toolbar layout (left → right):** Search input → Sort select + direction toggle → Filters button → View mode toggle → Stats

**Stats bar:** Shows `{cameras.length} cameras` — a plain count of whatever the current filters return. Do not use a "X of Y" fraction: all filtering is server-side so filtered and total are always the same number, making the fraction meaningless. The filter badge on the Filters button already signals when results are narrowed.

**Sticky toolbar pattern:** Use `sticky top-[68px] z-10` — NOT `top-16`. The nav is `h-16` (64px) plus a 4px burnt-orange accent border (`h-1`), making the true nav height 68px. Using `top-16` causes a visible 4px jump when scrolling starts. The wrapper needs no background or shadow — just `sticky top-[68px] z-10`. The white card inside provides its own `shadow-sm border`. Content below lives in a separate `<div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">`.

**Filter button badge:** Shows count of filters that differ from `DEFAULT_FILTERS`, excluding the search field (search has its own input). Badge is burnt-orange when panel is closed, white-on-olive when open.

**Header button hierarchy:** Use a split-button for the primary add action — left half fires the action directly (`Add Camera`), right half (chevron) opens a dropdown for secondary import paths (`Import Deployments`, `Import from GPX`). Rare or destructive actions (`End Season`) belong in a `⋮` overflow/kebab menu, never alongside everyday buttons. Close dropdowns on outside click via `useRef` + `useEffect`.

**SD free space parsing:** The sync script (`scripts/sync-cuddeback-cameras.js`) uses `parseStorageMB()` to parse Cuddeback's storage strings (e.g. `"28.8 GB"`) into MB for `sd_free_space_mb`. Never use `parseIntSafe()` for storage fields — it strips the decimal and ignores the unit, causing a ~1000x error for GB values and false low-storage alerts.

**Season year dropdown — always fetch independently:** Never derive season year options from the currently-loaded camera list. The default filter is "Active Only", so a cameras-derived list would only show the current season and hide past seasons from the dropdown. Instead, use `useSeasonYears()` (`src/lib/cameras/hooks.ts`), which calls `getSeasonYears()` (`src/lib/cameras/database.ts`) — a standalone `SELECT DISTINCT season_year` query that fires once on mount regardless of active filters. Current data: 2026 = 8 active deployments, 2025 = 17 inactive deployments.

**Camera search must include `cuddeback_name`:** The client-side search filter in `getCameraDeployments` (`src/lib/cameras/database.ts`) must match on `camera.hardware?.cuddeback_name` as its first check. `cuddeback_name` is the authoritative display name and the value stored in `stands.trail_camera_name` — omitting it means searching by camera name silently returns no results.

**Inline camera status popup — use `CameraCardV2` compact mode:** When surfacing camera status from another context (e.g. the stand card camera row), show a backdrop overlay containing `<CameraCardV2 camera={camera} mode="compact" showActions={false} />` rather than building custom status UI. This ensures consistent presentation with the Cameras tab. Add a "View in Cameras tab →" footer link for deeper drill-down. See `CameraStatusPopup` in `src/components/management/StandsTab.tsx` as the reference implementation.

**Stand form — trail camera field is a dropdown:** `StandFormModal` fetches active camera deployments on open and renders a `<select>` populated with `cuddeback_name` values. If the currently saved camera name is no longer active, it appears as a disabled `(inactive)` option so data isn't silently cleared on save.

### Property Map — Data Model

All linear and polygon property features (trails, roads, fields, food plots, water, property boundary) are stored in a single `property_features` table with GeoJSON geometry. The old `property_boundaries` table was replaced by this in the 2026-06-07 migration (#139).

**Table:** `property_features` — `id`, `name`, `feature_type` (boundary | trail | road | field | food_plot | water), `geometry` (jsonb — GeoJSON), `color` (optional hex override), `notes`, `active`, `created_at`, `updated_at`

**Why GeoJSON for geometry:**
- `L.geoJSON()` reads it natively — no manual coordinate conversion needed
- onX exports GeoJSON directly — import is a straight write
- Clear upgrade path to PostGIS `geometry` column if spatial queries are ever needed
- GeoJSON uses `[lng, lat]` order; `L.geoJSON()` handles this automatically (do not use `L.polyline()` / `L.polygon()` with GeoJSON data)

**Import flow:** onX exports → GeoJSON or GPX file → import UI previews on map → user sets `feature_type` + `name` → saved to `property_features`. Replaces the old `gpx-test` SQL-generation approach.

**Stands and cameras** remain as point features in their own tables (`stands`, `camera_deployments`) — do not add them to `property_features`.

**Active map component:** `src/components/map/PropertyMapV2.tsx` at `/property-map` — this is the canonical map. `PropertyMap.tsx` and the old `/property-map-v2` route were deleted in #140. Do not recreate them.

**Leaflet z-index isolation:** The PropertyMapV2 outer wrapper uses `isolation: 'isolate'` (inline style). This is required — without it, Leaflet's internal z-indexes (400–1000+) bleed into the page stacking context and sit above the navigation hamburger menu (z-50). Never remove this.

**Import flow:** `src/components/map/ImportFeaturesModal.tsx` — upload GeoJSON or GPX → auto-detect feature type → preview on map (gray dashed overlay via `previewFeatures` prop on PropertyMapV2) → upsert to `property_features`. GPX parsing uses browser DOMParser (no external library). End-to-end save flow verified in issue #162. The Import button lives inside PropertyMapV2's own header via the `onImportClick` prop — do not add a page-level sub-header to host it.

**Page width:** The `/property-map` page uses `max-w-7xl mx-auto px-4 sm:px-6 lg:px-8` — same as all other pages — so the map card aligns with the nav header width.

**Map layer color scheme** — locked; do not change without updating both `FEATURE_STYLES` and `LAYER_COLORS` in `src/components/map/PropertyMapV2.tsx`:

| Layer | Color | Hex | Rationale |
|---|---|---|---|
| Boundary | Bright orange | `#FE9920` | High contrast on satellite; distinct from stand burnt orange (#FA7921); weight 1.5, dashed |
| Trails | Clay earth | `#A0653A` | Dirt path feel; weight 2, dashed |
| Roads | Weathered wood | `#8B7355` | Neutral brown; weight 3, solid |
| Fields / food plots | Olive green | `#566E3D` | Natural fill over vegetation on satellite; semi-transparent |
| Water | Dark teal | `#0C4767` | Semantically obvious; shared with camera markers but visually distinct (line vs dot) |
| Stands | Burnt orange | `#FA7921` | Primary accent; matches stand card header icon |
| Cameras | Dark teal | `#0C4767` | Shared with water layer (different visual form) |

**Note:** `property_features.color` is an optional per-row hex override that takes precedence over the defaults above — useful for marking a specific trail or field differently.

### Stands Management Page — Card Design Pattern

**Two-section card layout (mirrors camera card pattern):**
- **Top section:** Stand identity and attributes — name, type, location, features. These are the things you *manage* (edit, toggle active, update).
- **Darker bottom section ("HISTORY" bar):** Read-only context pulled live from `hunt_logs` — last hunted date/time-of-day, hunts this season, total harvests. You are not managing hunt logs from the stand card; you are viewing a utilization summary, exactly like the camera card shows battery/signal from `camera_status_reports` without managing those reports.

**Why live query instead of denormalized stand fields:**
`Stand` records have `total_hunts` and `last_used_date` but nothing automatically updates them when a new hunt is logged (no sync script equivalent). A single `hunt_logs` query on tab load — grouped by `stand_id` — feeds all cards accurately. Revisit denormalization only if performance becomes a real issue.

**Where deeper stand history lives:**
- Card: summary snapshot (3 stats — total harvests, season hunts, all-time hunts)
- Detail modal: season-by-season breakdown (drill-down for one specific stand)
- Dashboard (issue #24): cross-stand analytics, comparative patterns

**V2 card info-box visual standards — apply to all cards (cameras, stands, hunts):**

The "report data" / "history" / info box at the bottom of full-mode cards must follow this standard, established by `CameraCardV2` and validated on `StandCardV2`:

- **Background/border:** `style={{ background: '#F5F4F0', border: '1px solid #E8E6E0' }}` — do NOT use Tailwind `bg-morning-mist` (it's a noticeably darker beige)
- **Icon color:** `#566E3D` (olive-green / `forestGreen`) for all informational icons inside the box
- **Text color:** `#2D3E1F` (`forestShadow`) for all labels and values — no `text-weathered-wood` (brown) inside the box
- **Section header label** (e.g. "HISTORY", "CAMERA REPORT DATA"): `#566E3D` bold
- **Column group headers** (e.g. "2026 Season", "All Time"): small (`text-[9px]`), `forestShadow`, above the numbers — not floating next to the section title
- **Secondary/muted group:** Use `opacity-70` on both numbers and labels — do not reduce font size
- **Supplementary footnote text** (e.g. "· AM"): `text-weathered-wood/80` — the one place brown is acceptable inside the box
- **Per-stat colors are decoration, not data** — only use color inside the box to signal actionable state (e.g. battery critical = clay-earth). Never use color just to differentiate stats that already have labels.

**Notes/description field — standard box treatment:**
`hunt.notes` (HuntCardV2) and `stand.description` (StandCardV2) are semantically equivalent — both are free-text annotations. Both render identically in full mode using the standard info-box:
```tsx
<div className="mt-2 p-2 rounded-md" style={{ background: '#F5F4F0', border: '1px solid #E8E6E0' }}>
  <div className="flex items-center gap-1 mb-1">
    {React.createElement(getIcon('fileText'), { size: 12, style: { color: '#566E3D' } })}
    <span style={{ color: '#566E3D', fontWeight: 'bold', fontSize: '12px' }}>NOTES</span>
  </div>
  <p className="text-xs italic" style={{ color: '#2D3E1F' }}>&quot;{text}&quot;</p>
</div>
```
Never render notes/description as a bare `<p>` tag. Always use this box. Not shown in compact or list modes.

**Icon color rules by view mode:**
- **Full view:** Single uniform color (`#566E3D`) for all feature/attribute icons inside info boxes. Color without semantic meaning adds noise when labels are present.
- **Compact view:** Per-feature colors are acceptable and useful — icons appear without labels, so color acts as a fast visual differentiator.
- **Card header stand-type icon:** Burnt-orange (`#FA7921`) is intentional as a card identity marker — leave it alone.

**HuntCardV2 full-mode header pattern:**
The card header is a single non-wrapping flex row: `DateIcon` + weekday title + two `HuntChip`s + actions. Key rules:
- **Title:** Use `formatHuntCardTitle()` — returns "Today" / "Yesterday" / full weekday name ("Wednesday"). Never include the numeric date in the title; `DateIcon` already shows day + month abbreviation.
- **Chips:** Two label-only `HuntChip`s — season year (muted-gold) and AM/PM (bright-orange/clay-earth/olive). No icons in chips. Sizing: `px-1.5 py-px`, `fontSize: 10px`, `rounded-full`, inline `${color}18` background + `${color}30` border.
- **Why no icons in chips:** Icons + label at 10px became unreadable and stole width from the title. DateIcon already encodes AM/PM via color; the chip label alone is sufficient.
- **Title truncation:** `flex-1 truncate` on the `<h3>`, chips and actions are `flex-shrink-0`. "Wednesday" (9 chars) is the longest possible title.

**HuntCardV2 compact-mode chip color assignments:**
Each chip color is unique across the compact title row — never reuse a color that's already claimed:
- AM/PM: brightOrange / clayEarth / oliveGreen
- Temperature: mutedGold (neutral, distinct from AM/PM and results)
- Harvest: brightOrange (matches AM, acceptable — harvest IS the result of an AM/PM hunt)
- Sightings: darkTeal

**HuntCardV2 — `DateIcon` sizing:**
`DateIcon` accepts a `small` boolean prop. Default (false) is 40×40px for full/compact cards. `small={true}` renders 24×24px for list-mode table rows. Always use `<DateIcon hunt={hunt} small />` in list mode.

**HuntCardV2 — harvest left-border via `BaseCard` props:**
Do NOT use `border-{color}` via `className` to add a harvest highlight border. `BaseCard` sets `border-gray-200` in its base styles, which wins over any Tailwind color class added via `className` (Tailwind stylesheet order). Instead, use:
```tsx
<BaseCard
  highlighted={hunt.had_harvest || (hunt.harvest_count ?? 0) > 0}
  highlightColor={HUNTING_COLORS.brightOrange}
  ...
>
```
`BaseCard` applies `highlightColor` as an inline `style={{ borderLeftColor: ... }}` which always beats class-based styles.

**HuntCardV2 — weather data model:**

Weather on hunt cards comes entirely from `daily_weather_snapshots` — the hunt entry form captures none of it manually. Two triggers keep `hunt_logs` populated:
1. `trigger_update_hunt_logs_weather` — fires on snapshot INSERT/UPDATE, fills matching hunt_logs rows where `weather_fetched_at IS NULL`
2. `trigger_populate_hunt_weather_on_insert` — fires BEFORE INSERT on hunt_logs, pulls from an existing snapshot immediately

If records are ever missing weather, run `SELECT * FROM backfill_hunt_weather_data()` in the Supabase SQL editor.

That only copies existing snapshots. If the snapshot itself is missing, the daily GitHub Action (`daily-weather-collection.yml` -> `scripts/collect-weather.js`) collects any gap in the last 14 days on its next run. For older gaps, run the workflow manually with a larger `lookback_days`.

**Moon illumination — `moon_illumination` is phase position, not percentage:**
The `moon_illumination` field (and `moonphase` in `daily_weather_snapshots`) stores a 0–1 cycle position (0 = new moon, 0.5 = full moon), NOT illumination percentage. To display as illumination:
```typescript
const illumination = (1 - Math.cos(2 * Math.PI * phase)) / 2  // → 0–1
`${Math.round(illumination * 100)}%`  // → "100%" at full moon
```
Never use `phase * 100` directly — that gives "50%" for a full moon.

**Barometric pressure — `weather_conditions` JSONB fields (added 2026-05-21, #149):**

`daily_weather_snapshots` now has `pressure_mb`, `pressure_dawn_mb`, `pressure_dusk_mb`, `pressure_change_24h`, `pressure_trend`. All five are propagated into `hunt_logs.weather_conditions` by both weather triggers. Dawn/dusk windows are sunrise/sunset-relative from hourly data (dawn: sunrise−2h to sunrise+1h; dusk: sunset−1h to sunset+1h).

`pressure_trend` values: `rapid_rise | rising | stable | falling | rapid_fall`. Thresholds (mb/24h) live in `PRESSURE_TREND_THRESHOLDS` at the top of `src/lib/weather/weather-service.js` — change there only; do not hardcode thresholds elsewhere.

**Pressure display rules:**
- **Full card:** show the trend chevron icon (olive-green, consistent with info-box standard) + `**Pressure:** {trend label}`. For `stable`, use the gauge icon instead of minus. Tooltip carries mb/24h change + absolute pressure.
- **List mode:** gauge icon + trend chevron side by side, tooltip only.
- **Detail modal:** full row with trend icon + label + mb change in parens, plus an indented sub-row showing raw dawn/dusk mb values.
- Trend labels: Rapid Rise, Rising, **Steady** (not "Stable" — that means atmospheric stability, not pressure trend), Falling, Rapid Drop.
- Pick `pressure_dawn_mb` for AM hunts, `pressure_dusk_mb` for PM hunts, `pressure_mb` otherwise.
- Hide the pressure row entirely if `pressure_trend` is null (no previous day to compare against).

`TREND_DISPLAY` map lives in `HuntCardV2.tsx`; matching `PRESSURE_TREND_META` lives in `HuntDetailModal.tsx`. Keep them in sync.

**Backfilling pressure into existing hunt_logs:** existing records have `weather_fetched_at` set, so triggers won't update them. Use a targeted `UPDATE hunt_logs SET weather_conditions = weather_conditions || jsonb_build_object(...)` joined to `daily_weather_snapshots`.

**Dawn/dusk temperature method (fixed #158, 2026-05-21):** `temp_dawn` and `temp_dusk` in `daily_weather_snapshots` are now computed by averaging actual hourly readings in sunrise/sunset-relative windows — same approach as `pressure_dawn_mb`/`pressure_dusk_mb`. The old `interpolate_dawn_dusk_temps` DB function is no longer called and can be dropped. Backfill script: `npm run weather:backfill-temps`.

**Sky condition over raw precipitation:**
Use `weather_conditions.summary` ("Clear", "Partly Cloudy", "Mostly Cloudy", "Overcast", "Rainy") for hunt card display instead of the raw `precipitation` inches. The summary is computed from cloud cover + precip by the weather trigger and stored in the JSONB blob. Extract with:
```typescript
const getSkyCondition = (conditions: unknown): string | null => {
  if (!conditions || typeof conditions !== 'object' || Array.isArray(conditions)) return null
  const c = conditions as Record<string, unknown>
  return typeof c.summary === 'string' ? c.summary : null
}
```

**`src/lib/stands/constants.ts` still uses direct lucide-react imports (intentional):**
The `STAND_TYPES`, `TIME_OF_DAY_OPTIONS`, and `FEATURE_ICONS` constants store `LucideIcon` component references as values (e.g. `icon: LadderIcon`). Converting these to icon name strings requires changing the type and all consumers. This file is only imported by `useStands.ts` (for `DEFAULTS`/`PERFORMANCE_THRESHOLDS` — not the icon constants). Tracked under issue #33. Do not attempt to fix mid-task.

**Sightings:** captured in `hunt_sightings` table (linked to `hunt_logs`). The management SightingsTab (`src/components/management/SightingsTab.tsx`) allows browsing and inline editing all sightings. The hunt entry form captures sightings inline (#112, closed 2026-05-19). Cross-stand sighting analytics (issue #23) still require future schema work.

### Reports (`/reports`)

Read-only hunt analysis for all logged-in members (`/reports` is in the middleware's protected routes). Management (editing) stays in `/management`. The plan and its decisions are in `docs/plans/reports-page.md`.

**Architecture:**
- `src/app/reports/page.tsx` (Server Component) loads every sit with `getReportSits()` (`src/lib/reports/data.ts`) and works out the default season. Then it hands everything to `ReportsView` (client).
- The data is small (hundreds of sits), so the client filters and aggregates in the browser. Filters live in URL params (`season`, `type`, `hunter`, `stand`, `inactive`, `incomplete`, `calrates`).
- `src/lib/reports/` holds pure, isomorphic modules (`types.ts`, `build.ts`, `metrics.ts`, `data-quality.ts`) that both server and client import. Only `data.ts` touches Supabase.
- No schema changes and no views. Revisit (a SQL view or RPC) only if sits reach the thousands.

**Metric definitions (`metrics.ts`, keep in sync with the plan doc):**
- Sit = one `hunt_logs` row. Saw deer = at least one `hunt_sightings` row with `animal_type = 'Deer'`. Deer per sit = deer seen / sits.
- Harvest rate = sits with a harvest / sits. `harvests` is the total and includes calendar-only harvests.
- `SMALL_SAMPLE = 10`: below that, rows are faded and marked "small sample".
- Morning/evening stand label: 10+ sits on each side and a 15-point difference in saw-deer rate (`LEAN_MIN_SITS`, `LEAN_MIN_DIFF`).

**Default season:** the current deer season if one is open today (`getCurrentSeason('deer')`), otherwise the most recent season that has started. Spring shows last season.

**Data-quality rules (`data-quality.ts`, the only place they're defined):**
- `INCOMPLETE_SEASONS` (2022) are dropped from "All seasons" unless toggled on. Picking the season explicitly always shows it.
- Calendar-only hunts (notes start with `From calendar entry`, from the 2018-2024 import) count in harvest totals but not in rates unless toggled.
- `SEASON_NOTES` footnote 2019 (estimated dates), 2021 (Oct-Dec only) and 2024.
- Inactive stands are hidden from the stand table by default, but their sits always count in the totals.
- Guests under the shared Guest account are grouped as "Guests", with real names from `Guest: <name>` in the notes.

**Acceptance check:** `node scripts/reports/check-metrics.mts` (Node 22.18+, runs TypeScript directly, read-only with the service key). It reproduces the old spreadsheets' own AM/PM tallies and the plan's preview numbers through the same functions the page uses. Run it after changing `build.ts`, `metrics.ts` or `data-quality.ts`.

### HuntsTab — Season Filtering

**Two separate "season" fields exist on `hunt_logs` — never conflate them:**

- **`hunting_season`** (varchar, nullable) — the *type* of hunting season (archery, blackpowder, gun, all_seasons). Optional, user-supplied. As of 2026-04-29 this is null on all records because the hunt entry form doesn't expose it yet (issue #107).
- **`season`** (varchar, nullable) — the *year* of the hunting season. Hardcoded DEFAULT '2025' was dropped in issue #108 (2026-05-12); column is now nullable. Not exposed by the `hunt_logs_with_temperature` view. Always derive season year from `hunt_date` instead.

**Always derive season year from `hunt_date`, not from either column:**
```typescript
// ✅ CORRECT — always accurate, no dependency on unpopulated fields
data.map(h => h.hunt_date.substring(0, 4))  // derive season options
h.hunt_date.startsWith(filters.season)       // filter by season
```

**Why:** `hunting_season` is null for all existing records. `season` has a hardcoded default and is not in the view. `hunt_date` is always populated and correct.

### Working with Forms
- Use `react-hook-form` for form state management
- Use `zod` for validation schemas
- Follow pattern in `src/components/hunt-logging/` for reference

**Zod + HTML select empty-string trap:**
HTML `<select>` elements return `""` (empty string) when the "not set" option is chosen. Zod's `.nullable()` accepts `null` but NOT `""`, so a schema like `z.enum([...]).nullable()` will silently fail validation when the user leaves a select blank — the form never calls the save function, and no error is visible if that field is on a different tab than the one currently shown.

Fix pattern for optional enum selects:
```typescript
// Schema — accept "", null, or a valid enum value
field: z.union([z.enum(['A', 'B']), z.literal(''), z.null()]).optional(),

// Submit handler — coerce '' to null before writing to DB
field: (data.field === '' ? null : (data.field ?? null)) as 'A' | 'B' | null,
```

Do NOT use `z.preprocess` for this — it changes the inferred input type to `unknown`, which breaks react-hook-form's TypeScript types.

## Session Workflow Skills

Two slash commands are available to keep sessions focused:

- **`/start`** — Run at the beginning of every session. Checks pending plans, pulls open GitHub issues, recommends the best next task, then confirms the session goal.
- **`/done`** — Run at the end of every session. Verifies changes, commits, captures decisions into CLAUDE.md, flags obsolete docs, and summarizes what was accomplished.

Skills live in `~/.claude/commands/` (global, available in all projects). If you don't use `/start`, ask yourself: "what exactly am I trying to finish today?"

### Task Backlog

GitHub Issues (`thisdwhitley/hunt-club-website`) is the primary task backlog. When starting a session, use the GitHub MCP to pull open issues and recommend the best one to tackle. File new tasks as issues rather than keeping them in notes or memory.

### Approved Plans

Approved implementation plans are stored in `~/.claude/plans/` (e.g., `/Users/daniel/.claude/plans/cosmic-sniffing-lightning.md`). At `/begin`, always check this directory for pending plans before looking at in-repo docs like `INTEGRATION_STATUS.md`.

## Key Files Reference

- `package.json` - Scripts and dependencies
- `tailwind.config.ts` - Complete theme configuration
- `src/components/Navigation.tsx` - Main navigation component
- `src/lib/navigation/navigation-config.ts` - Navigation configuration
- `src/lib/supabase/client.ts` - Browser Supabase client
- `src/lib/supabase/server.ts` - Server Supabase client
- `src/lib/shared/icons/` - Centralized icon registry
- `src/lib/utils/date.ts` - Date/timezone utilities (CRITICAL!)
- `src/hooks/useAuth.ts` - Authentication hook
- `WORKFLOW.md` - Detailed development workflows
- `PROJECT_CONTEXT.md` - Project requirements and context
- `DESIGN_SYSTEM.md` - Complete design system documentation
- `docs/database/migrations.md` - Database change history
- `docs/KNOWN_ISSUES.md` - Known limitations and technical debt
- `docs/database/schema.md` - Human-readable schema documentation with field context
- `docs/refactoring/CARD_SYSTEM_V2_FINAL.md` - Card System V2 implementation guide

