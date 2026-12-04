/** Dock 图标 id。框架拼接的是 href="#${icon}"，所以 addDock 的 icon 必须用这个裸 id，不能带 # */
export const DOCK_ICON = "iconSpdDuck";

/**
 * 侧边栏 Dock 图标：黄色小鸭，与集市卡片的 icon.png 同一套配色（黄身、橙喙）。
 * 思源只在 <svg> 上写 fill: currentColor（app/scss 的 `svg {fill: currentColor}`），所以路径自带 fill 就能保持黄色，
 * 不随主题文字色变化；选中态靠思源给图标的底色区分。
 * 眼睛是头里反向绕行的子路径，靠 nonzero 规则镂空；喙最后画，压在头上。
 */
export default `<symbol id="${DOCK_ICON}" viewBox="0 0 32 32">
<path fill="#ffca28" d="M19.5 3.5a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13zM21.8 6.7a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z"/>
<path fill="#ffca28" d="M22.5 14.5C25.8 16.2 27 20 25.2 23.6 23.8 26.6 20 28.6 15 28.6 10.6 28.6 7 27.4 4.9 24.6 4 23.5 3.3 22 2.4 20.4 4.8 20.7 7.4 19.6 9.9 18.4 13 16.8 17.2 15.6 22.5 14.5z"/>
<path fill="#f39121" d="M27.2 10.2a3.2 2.1 0 1 1 0 4.2a3.2 2.1 0 1 1 0-4.2z"/>
</symbol>`;
