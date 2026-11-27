/** IPC channels between the preload bridge and the main process. */
export const CHANNELS = {
  info: "codefactory:info",
  pickFolder: "codefactory:pick-folder",
  notify: "codefactory:notify",
  notificationClick: "codefactory:notification-click",
  openExternal: "codefactory:open-external",
  setBadge: "codefactory:set-badge",
  navigate: "codefactory:navigate",
  browserShow: "codefactory:browser-show",
  browserHide: "codefactory:browser-hide",
  browserCapture: "codefactory:browser-capture",
  browserInspect: "codefactory:browser-inspect",
  browserShortcut: "codefactory:browser-shortcut",
} as const;
