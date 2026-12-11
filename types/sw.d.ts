// Service Worker（fx-sw.js）の型チェック用の宣言（tsconfig.sw.json だけで読む）

// lib.webworker の self は WorkerGlobalScope で、SW だけのもの（clients・registration・fetch などのイベント）がない。
// self の宣言は上書きできないので、WorkerGlobalScope に SW のものを足す
interface WorkerGlobalScope {
  readonly clients: Clients;
  readonly registration: ServiceWorkerRegistration;
  skipWaiting(): Promise<void>;
  addEventListener<K extends keyof ServiceWorkerGlobalScopeEventMap>(type: K,
    listener: (this: ServiceWorkerGlobalScope, ev: ServiceWorkerGlobalScopeEventMap[K]) => any,
    options?: boolean | AddEventListenerOptions): void;
}

// Periodic Background Sync のイベント（Chrome・Edge だけ。lib.webworker にはまだない）
interface PeriodicSyncEvent extends ExtendableEvent { readonly tag: string; }
interface ServiceWorkerGlobalScopeEventMap { periodicsync: PeriodicSyncEvent; }

// importScripts で読み込む、画面と共有する関数（js/alert-core.js・js/sw-core.js が globalThis に置く）
declare var fxAlertCore: any;
declare var fxSwCore: any;
