/** Which Lucide icons are in the evora-icons library, by section, in the order they are shown. */
const words = (text) => text.trim().split(/\s+/);

export const ICON_SECTIONS = {
  Interface: words(`search menu house settings settings-2 sliders-horizontal ellipsis ellipsis-vertical plus minus check x circle-plus circle-minus circle-check circle-x info circle-help circle-alert triangle-alert octagon-alert badge-check loader power eye eye-off lock lock-open key zoom-in zoom-out toggle-left toggle-right funnel list layout-grid grid-2x2 panel-left panel-right columns-2 rows-2 scan qr-code fingerprint-pattern pin target gauge activity`),
  Arrows: words(`arrow-up arrow-down arrow-left arrow-right arrow-up-right arrow-down-left arrow-left-right arrow-up-down chevron-up chevron-down chevron-left chevron-right chevrons-left chevrons-right chevrons-up-down corner-down-right move maximize-2 minimize-2 refresh-cw rotate-ccw undo-2 redo-2 log-in log-out external-link link trending-up trending-down`),
  'Editing and files': words(`pencil copy scissors clipboard clipboard-check trash-2 save download upload archive file file-text file-plus files folder folder-open folder-plus paperclip notebook book book-open bookmark printer share-2`),
  'Text and design': words(`type bold italic underline strikethrough heading align-left align-center align-right list-ordered quote palette paintbrush pen-tool pipette crop layers component frame square circle triangle star hexagon wand-sparkles sparkles`),
  'People and messages': words(`user users user-plus user-check circle-user contact mail inbox message-circle message-square send reply phone phone-call at-sign bell bell-off smile thumbs-up thumbs-down heart globe`),
  'Time and dates': words(`clock timer hourglass alarm-clock history calendar calendar-days calendar-check`),
  Media: words(`image images camera video film music headphones mic mic-off play pause skip-back skip-forward volume-2 volume-x`),
  'Shopping and money': words(`shopping-cart shopping-bag store credit-card wallet receipt tag percent badge-percent dollar-sign gift package truck`),
  'Charts and data': words(`chart-column chart-bar chart-line chart-pie table database hard-drive server cloud`),
  'Devices and code': words(`monitor laptop smartphone tablet tv keyboard mouse cpu wifi bluetooth battery plug usb code terminal git-branch bug webhook bot shield shield-check ban`),
  'Work and buildings': words(`briefcase building building-2 hammer wrench lightbulb rocket flag award trophy medal graduation-cap`),
  'Travel and places': words(`map map-pin navigation compass plane car bike train-front ship umbrella bed bath sofa`),
  'Weather and nature': words(`sun moon cloud-rain cloud-snow wind thermometer droplet flame leaf tree-pine flower paw-print dog cat`),
  'Food, health and play': words(`coffee pizza utensils apple cake heart-pulse stethoscope pill dumbbell gamepad-2`),
};
