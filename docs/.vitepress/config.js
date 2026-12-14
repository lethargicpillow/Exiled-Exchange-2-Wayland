import { defineConfig } from 'vitepress'

const BASE = '/Exiled-Exchange-2-Wayland/'

export default defineConfig({
  title: 'Exiled Exchange 2 — KDE Wayland fork',
  description: 'Unofficial KDE Wayland compatibility fork of Exiled Exchange 2',
  base: BASE,
  mpa: true,
  head: [
    ['link', { rel: 'shortcut icon', type: 'image/png', href: `${BASE}favicon.png` }]
  ],
  markdown: {
    theme: 'light-plus',
    attrs: {
      leftDelimiter: '{:',
      rightDelimiter: '}'
    }
  },
  themeConfig: {
    // logo: 'TODO', https://github.com/vuejs/vitepress/issues/1401
    appVersion: '1.0.101-wayland.1',
    github: {
      releasesUrl: 'https://github.com/lethargicpillow/Exiled-Exchange-2-Wayland/releases'
    },
    socialLinks: [
      {
        text: 'GitHub',
        color: '#181717',
        link: 'https://github.com/lethargicpillow/Exiled-Exchange-2-Wayland'
      }
    ],
    sidebar: [
      {
        items: [{
          text: 'Download',
          link: '/download'
        }, {
          text: 'Quick Start',
          link: '/quick-start'
        }
        ]
      },
      {
        items: [{
          text: 'Chat commands',
          link: '/chat-commands'
        }, {
          text: 'OCR Guide',
          link: '/ocr-guide'
        }]
      },
      {
        items: [{
          text: 'Common issues',
          link: '/issues'
        }, {
          text: 'FAQ',
          link: '/faq'
        }]
      }
    ]
  }
})
