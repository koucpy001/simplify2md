/// <reference types="vite/client" />

declare module 'virtual:markdown-worker-url' {
    const url: string
    export default url
}

declare module '*.vue' {
    import type {DefineComponent} from 'vue'
    const component: DefineComponent<{}, {}, any>
    export default component
}
