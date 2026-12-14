// Scope ownership and cooldown to the current league/realm.
export class PriceRefreshGate {
  private key: string | undefined;
  private active: AbortController | undefined;
  private lastSuccess: number | undefined;
  private retryAt = 0;
  private readonly retryInterval: number;
  private readonly updateInterval: number;

  constructor(retryInterval: number, updateInterval: number) {
    this.retryInterval = retryInterval;
    this.updateInterval = updateInterval;
  }

  select(key: string | undefined): boolean {
    if (key === this.key) return false;
    this.active?.abort();
    this.active = undefined;
    this.key = key;
    this.lastSuccess = undefined;
    this.retryAt = 0;
    return true;
  }

  begin(now: number, force: boolean, interested: boolean): AbortController | undefined {
    if (!this.key || this.active || now < this.retryAt) return;
    if (!force && (!interested ||
      (this.lastSuccess !== undefined && now - this.lastSuccess < this.updateInterval))) return;
    this.active = new AbortController();
    return this.active;
  }

  owns(controller: AbortController): boolean {
    return this.active === controller;
  }

  finish(controller: AbortController, success: boolean, now: number): boolean {
    if (!this.owns(controller)) return false;
    this.active = undefined;
    if (success) {
      this.lastSuccess = now;
      this.retryAt = 0;
    } else {
      this.retryAt = now + this.retryInterval;
    }
    return true;
  }
}
