import { nativeImage } from 'electron'

// The mark of Steady, the `Activity` of Lucide, at 18 points for the usual and the Retina scale. macOS colours a
// template image as the menu bar needs.
const usual =
  'iVBORw0KGgoAAAANSUhEUgAAABIAAAASCAYAAABWzo5XAAAA/0lEQVR4nKySPQrCQBCFx6gINnqEIPjTegMrMakEW4/gUSw9gmBnpQkqgtewUMETiI0oQnxjJpBosq7RBx+77EzezkzWoD8pp4iVZT2RhjKK2BZ4oEE/VMQf12RfF1OljIRzO7TvkIaSWluCC/kV82UWpTAqgjMYiNEQlMBVZRTXGreSBQ5wQQG06IMCowpYgQ0Yy/4IdmBP0Tk1wURyeQRm2IjlyToC/dD5nKIz4niXXqR6R4FsMTMl/wB6YBpOymkYrckfNFfFs7uBWZqKWMFzyMrlb2/L0PN5/j1LDJy4BF2jBchLRW5cgm5rLB7yHVTjgjrDDtRWBb+pSKkHAAAA//98Py0QAAAABklEQVQDABBZJpXGrc0hAAAAAElFTkSuQmCC'
const retina =
  'iVBORw0KGgoAAAANSUhEUgAAACQAAAAkCAYAAADhAJiYAAACMklEQVR4nOyYy0tVURTGv9SooBfRY2BUo8qgqOgBEeGkMkc16A9o0F/QuEY1adwwokHDqCDBo+DAgSOfA0UdKg4UxQeCIPj6Fncd7uK6D3dv71JE/ODHWa7j3X7utc8+a9867DPVYZ/pQBi6SH4p5+GseqTrC3lP7pCjpAOOOoJ0TZArGk+Sq3BUasluGjPQuAmOSjXUEsi9hKNSDb3Q67picy5KWUPHyJJee/SzT8gqOaPXmpUyQ8/UjChD+emSXDOclGLolYk7UTKVqwVOSinZCLlFFsk5zc2Ts2RU79Ws2Bm6bP6gzMym0q65Jv2dPTNkS2JLZXfpVjgo1lBrgQlrzuXxb6j4Wd5td8kpk7tP3mjcT6bNvRkySO6R5zreGsKSf/4GuWRyy2QI5T1tm6FPSpG+BXKZGjpNHqO0R1XqHfmKcHfwkXyGcW21gWJ9Jz8RNpQr9BppJj8Q2apUPvahkomkTGMFY8gsL5CTpI88rLjfSx5o/IEMmHvbSraT9iOkv+S1xhfInMaNZErj3+RttYG8Wlj75Nmy2e2iHRHyMtSGsAkb/0eEvEomGifXySxKfbeMnb9ahsntmEEa4KdMDckakr3ruJoRRffdnscgu0Zk17ZrKUOkPEtmG7hucoI8QmID5zlDq2pE9BTlvacLCd2k98k1Xyv1Zuykc5u3oSwyVyjPNZTLHiQlvoYE7caXDf9M/AeJ2snZvpqkP2rUq7QyKykf3o2S1aTDL6yqaQsAAP//D1Ox8gAAAAZJREFUAwDSvFm8X9UEsgAAAABJRU5ErkJggg=='

export function trayIcon() {
  const image = nativeImage.createEmpty()
  for (const [scaleFactor, png] of [
    [1, usual],
    [2, retina],
  ] as const)
    image.addRepresentation({ scaleFactor, dataURL: 'data:image/png;base64,' + png })
  image.setTemplateImage(true)
  return image
}
