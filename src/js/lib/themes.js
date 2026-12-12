// A family always supplies both modes. Keep these values as opaque colours so
// the same tokens can be used by CSS, canvas and the settings swatches.
export const themes = {
  gold: {
    label: 'studio.gold',
    dark: { chrome: '#121214', panel: '#17171a', bg: '#1c1c20', card: '#232329', field: '#222227',
      text: '#e8e4de', dim: '#aba69e', accent: '#d1b476', line: '#303034', ink: '#241e14' },
    light: { chrome: '#e9e5db', panel: '#f1eee6', bg: '#faf9f5', card: '#fffefa', field: '#ffffff',
      text: '#332e2a', dim: '#6b6358', accent: '#8b642f', line: '#dedad0', ink: '#ffffff' }
  },
  forest: {
    label: 'studio.forest',
    dark: { chrome: '#101916', panel: '#16211d', bg: '#1c2924', card: '#23352d', field: '#25362f',
      text: '#e3ece4', dim: '#a3b8ac', accent: '#9ad6a4', line: '#32483e', ink: '#102419' },
    light: { chrome: '#dce7dc', panel: '#e9f0e7', bg: '#f6f9f2', card: '#fcfffa', field: '#ffffff',
      text: '#24352b', dim: '#516557', accent: '#326848', line: '#cddacc', ink: '#ffffff' }
  },
  tide: {
    label: 'studio.tide',
    dark: { chrome: '#111722', panel: '#171f2d', bg: '#1d2737', card: '#253246', field: '#233144',
      text: '#e1e9f4', dim: '#a2b3c9', accent: '#94c9f3', line: '#32435b', ink: '#132338' },
    light: { chrome: '#dfe8f3', panel: '#eaf0f8', bg: '#f7faff', card: '#ffffff', field: '#ffffff',
      text: '#1f3047', dim: '#4a6078', accent: '#315f91', line: '#d0dce9', ink: '#ffffff' }
  },
  rose: {
    label: 'studio.rose',
    dark: { chrome: '#1b1219', panel: '#241a21', bg: '#2c2029', card: '#382833', field: '#352631',
      text: '#f6e5ec', dim: '#c4a8b7', accent: '#f4a8c5', line: '#4b3442', ink: '#321624' },
    light: { chrome: '#f4dce6', panel: '#f9eaf0', bg: '#fff7fa', card: '#fffdfd', field: '#ffffff',
      text: '#402731', dim: '#775564', accent: '#a13763', line: '#e9cdd9', ink: '#ffffff' }
  },
  graphite: {
    label: 'studio.graphite',
    dark: { chrome: '#080808', panel: '#111111', bg: '#181818', card: '#222222', field: '#232323',
      text: '#eeeeee', dim: '#adadad', accent: '#d3d3d3', line: '#343434', ink: '#111111' },
    light: { chrome: '#dedede', panel: '#ebebeb', bg: '#fafafa', card: '#ffffff', field: '#ffffff',
      text: '#202020', dim: '#595959', accent: '#393939', line: '#d1d1d1', ink: '#ffffff' }
  }
};
