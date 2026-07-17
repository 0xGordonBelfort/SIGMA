// TwoToneTheme — the green-charcoal two-tone palette the platform header
// uses, as a route-scoped drop-in. Mount it ONCE on a page (server or client
// component) and every ink-class surface on that route — including the
// frozen LeftSidebar's chrome — remaps to the header palette. The frozen
// components themselves are never touched.
//
// Raw palette:
//   #0e100e  page + bar surface        #151815  raised panel
//   #161916  control surface           #1e221e  active surface
//   #232723  borders                   #2a2e2a  kbd/border accents
//   #8b938b  muted text                green-300/400/500 accents (unchanged)
export function TwoToneTheme() {
  return (
    <style
      dangerouslySetInnerHTML={{
        __html: `
.bg-ink-950,.bg-ink-900,.bg-ink-850{background-color:#0e100e!important}
[class~="bg-ink-900/60"]{background-color:rgba(14,16,14,.72)!important}
[class~="bg-ink-900/40"]{background-color:rgba(14,16,14,.6)!important}
[class~="bg-ink-900/95"]{background-color:rgba(14,16,14,.95)!important}
.bg-ink-800{background-color:#151815!important}
[class~="bg-ink-800/60"]{background-color:rgba(30,34,30,.7)!important}
[class~="bg-ink-800/40"]{background-color:rgba(30,34,30,.5)!important}
.bg-ink-700{background-color:#1e221e!important}
.border-ink-800{border-color:#232723!important}
.border-ink-700{border-color:#232723!important}
[class~="border-ink-700/60"]{border-color:rgba(35,39,35,.6)!important}
[class~="border-ink-700/50"]{border-color:rgba(35,39,35,.5)!important}
.border-ink-600{border-color:#2c322c!important}
.border-ink-400{border-color:#3a423a!important}
.divide-ink-700 > :not([hidden]) ~ :not([hidden]){border-color:#232723!important}
`,
      }}
    />
  );
}
