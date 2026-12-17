# Padoru Nero — Codex Pet

![preview](preview.gif)

Padoru 尼禄，会转圈的圣诞皇帝。工作时转圈，失败时晕头转向，等待时睡觉，还会看向你的鼠标。

Padoru Nero, the spinning Christmas emperor, as a Codex / Orca desktop pet.
She spins while you work, gets dizzy when things fail, naps while waiting, and looks toward your pointer (sprite v2, 16 look directions).

## Install

**Orca / Codex pet import:** download `padoru-nero.codex-pet` (or the `.zip`) from Releases and import it in your pet settings.

**Manual:** unzip into `~/.codex/pets/padoru-nero/` so you have:

```
~/.codex/pets/padoru-nero/
├── pet.json
└── spritesheet.webp
```

Then refresh pets in Settings and select **Padoru Nero**.

## Actions

| Row | State | Animation |
|---|---|---|
| 0 | idle | bouncing |
| 1 | running-right | dashing right |
| 2 | running-left | dashing left |
| 3 | waving | head shake |
| 4 | jumping | happy jump |
| 5 | failed | dizzy spiral eyes |
| 6 | waiting | sleeping |
| 7 | running | **the Padoru spin** |
| 8 | review | swaying |

Spritesheet: 1536×1872, 8×9 grid of 192×208 cells (v1).

## Note

Unofficial fan work. Nero Claudius and Fate belong to TYPE-MOON / Aniplex.
Not for commercial use.
| 9–10 | look | 16 directions toward pointer |
