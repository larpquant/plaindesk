// The drawing is built once. A fixed seed keeps the edges and reflections still on refresh.
let drawing
export function landscape() {
  if (drawing) return drawing
  let seed = 874
  const random = () => ((seed = seed * 16807 % 2147483647) - 1) / 2147483646
  const ridge = (points, roughness, trees = false) => {
    let path = ''
    for (let i = 1; i < points.length; i++) {
      const [x0,y0] = points[i - 1], [x1,y1] = points[i]
      for (let x = x0; x < x1; x += 2) {
        const y = Math.round(y0 + (y1 - y0) * (x - x0) / (x1 - x0) + (random() - .5) * roughness)
        path += (path ? 'L' : 'M') + x + ' ' + y
        if (trees && random() > .4) path += 'l1 -' + Math.ceil(random() * trees) + 'L' + (x + 2) + ' ' + y
      }
    }
    return path + 'L' + points.at(-1).join(' ') + 'V125H' + points[0][0] + 'Z'
  }
  const ranges = [
    ['#d4dcd7', [[20,117],[85,92],[137,91],[165,80],[186,85],[236,66],[250,69],[274,63],[300,74],[312,72],[337,81],[375,65],[390,71],[430,62],[456,85],[526,91],[586,125]], 3],
    ['#a8bbbb', [[7,123],[106,91],[187,105],[238,87],[248,87],[286,75],[299,81],[320,86],[338,82],[387,94],[460,83],[570,124]], 3],
    ['#809fa5', [[0,125],[36,108],[72,100],[113,75],[144,68],[163,51],[181,59],[193,54],[223,76],[233,76],[248,89],[263,92],[278,103],[314,114],[353,125]], 4],
    ['#688c94', [[184,125],[252,118],[327,98],[352,91],[370,80],[393,78],[425,57],[448,60],[472,76],[478,75],[506,89],[526,88],[566,118],[598,125]], 3],
    ['#466f7a', [[0,125],[36,102],[99,86],[112,87],[124,81],[169,92],[184,92],[213,105],[232,106],[256,115],[271,120],[311,125]], 3, 3],
    ['#345b66', [[315,125],[379,109],[403,108],[441,90],[461,89],[493,81],[530,95],[540,95],[600,121]], 2, 5],
    ['#234752', [[0,125],[30,108],[56,99],[85,103],[123,104],[150,111],[177,112],[195,118],[228,125]], 3, 7],
    ['#1f414c', [[397,125],[453,117],[490,114],[530,101],[553,108],[569,108],[600,123]], 2, 8]
  ]
  const mountains = ranges.map(([fill,points,r,t]) => '<path fill="' + fill + '" d="' + ridge(points, r, t) + '"/>').join('')
  const reflection = (n, warm) => Array.from({length:n}, () => {
    const y = random(), distance = (warm ? 34 : 270) * (1 - y * .66)
    const x = Math.round((warm ? 324 : 300) + (random() - .5) * 2 * distance)
    return 'M' + x + ' ' + Math.round(128 + y * 27) + 'h' + (warm ? 4 : 7) * Math.ceil(random() * 6)
  }).join('')
  drawing = `<svg class="landscape" viewBox="0 0 600 162" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="haze">
        <stop stop-color="white" stop-opacity="0"/><stop offset=".18" stop-color="white"/>
        <stop offset=".82" stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/>
      </linearGradient>
      <mask id="horizon"><rect width="600" height="162" fill="url(#haze)"/></mask>
      <linearGradient id="sun" x2="0" y2="1"><stop stop-color="#f27541"/><stop offset="1" stop-color="#ffb675"/></linearGradient>
      <pattern id="ink" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".65" fill="#fff" opacity=".47"/></pattern>
    </defs>
    <g mask="url(#horizon)">
      <g class="sunrise"><circle cx="327" cy="56" r="40" fill="url(#sun)"/><circle cx="327" cy="56" r="40" fill="url(#ink)" opacity=".65"/></g>
      <g class="flock" stroke="#46626a" stroke-linecap="round" stroke-width="1.6">
        <path d="M229 37q6 0 9 5 2-6 9-8m-28 15q4 0 6 3 2-4 6-5m20-24q3 0 5 3 2-4 7-4"/>
      </g>
      <g class="ranges">${mountains}
        <path fill="#c0d1ca" d="m110 78 34-11 19-16-8 15-8 3-5 4-2-3zm60-8 11-11 12-5-9 7-3 5-3-2zm223 7 32-20-8 9-7 2-7 5-3-1z"/>
        <path fill="#e3e8db" opacity=".8" d="m144 67 19-16-3 10-3-1-6 5-1-2zm40-8 9-5-4 5-1-1-4 4zm235 1 6-3 11 1-7 2-4-1-5 4z"/>
        <path fill="url(#ink)" opacity=".28" d="M0 125 101 90 124 83 184 94 214 108 270 125Zm316 0 89-16 74-25 49 14 72 25Z"/>
      </g>
      <path d="${reflection(76,false)}" stroke="#689099" stroke-width="1" opacity=".36"/>
      <path class="glints" d="${reflection(23,true)}" stroke="#f59659" stroke-width="1.6" opacity=".78"/>
    </g>
  </svg>`
  return drawing
}
