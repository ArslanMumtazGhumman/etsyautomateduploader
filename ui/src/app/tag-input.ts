import { Component, input, model } from '@angular/core';

/** Chip-style input for tags/materials. Enter or comma adds, Backspace on empty removes last. */
@Component({
  selector: 'app-tag-input',
  template: `
    <div class="tag-input" (click)="inp.focus()">
      @for (t of values(); track $index) {
        <span class="chip" [class.bad]="t.length > maxLen()">
          {{ t }}
          <button type="button" (click)="remove($index); $event.stopPropagation()" [attr.aria-label]="'Remove ' + t">×</button>
        </span>
      }
      <input #inp [placeholder]="values().length >= max() ? '' : placeholder()"
             (keydown)="key($event, inp)" (blur)="add(inp)" (paste)="paste($event, inp)" />
    </div>
    <div class="hint">
      <span [class.over]="values().length > max()">{{ values().length }}/{{ max() }}</span>
      · each up to {{ maxLen() }} characters · Enter or comma to add
    </div>
  `,
})
export class TagInput {
  readonly values = model<string[]>([]);
  readonly max = input(13);
  readonly maxLen = input(20);
  readonly placeholder = input('Add…');

  add(inp: HTMLInputElement) {
    const parts = inp.value.split(',').map((s) => s.trim()).filter(Boolean);
    inp.value = '';
    if (!parts.length) return;
    const cur = [...this.values()];
    for (const p of parts) {
      if (cur.length >= this.max()) break;
      if (!cur.some((c) => c.toLowerCase() === p.toLowerCase())) cur.push(p);
    }
    this.values.set(cur);
  }

  key(e: KeyboardEvent, inp: HTMLInputElement) {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); this.add(inp); }
    else if (e.key === 'Backspace' && !inp.value && this.values().length) this.remove(this.values().length - 1);
  }

  paste(e: ClipboardEvent, inp: HTMLInputElement) {
    const text = e.clipboardData?.getData('text') ?? '';
    if (!text.includes(',') && !text.includes('\n')) return;
    e.preventDefault();
    inp.value += text.replace(/\n/g, ',');
    this.add(inp);
  }

  remove(i: number) { this.values.set(this.values().filter((_, j) => j !== i)); }
}
