// The pixel work behind scripts/make-theme.js (docs/themes.md, "Make a theme"), on what macOS has built in: ImageIO and
// CoreGraphics to read, scale and write, Vision to lift a character off its background. No install, no network, no cost.
// make-theme.js compiles this once (swiftc, cached by the file's hash) and runs it per step; every command prints one line
// of JSON on stdout, or an error on stderr and exits 1.
//
//   info <image>                                    → { w, h, alpha, bbox, face }
//   background <in> <out.jpg> <long side> <thumb.jpg> <thumb w> <thumb h>
//                                                   → { w, h, veil, menuVeil, light }: the art scaled to fit the long side,
//                                                     its veil picked from its dark tones, its thumbnail (16:10, bottom centre)
//   cutout <in> <out.png> <max h>                   → { w, h, method, face, edge }: the character, background removed (its own
//                                                     alpha, else Vision's foreground mask, else a flood from the border's
//                                                     colour), trimmed to its bounds with a small margin. backdrop: the
//                                                     flat backdrop's colour or null; pale: the share of the character
//                                                     that is that colour; holes: the share of Vision's character cleared
//                                                     all the same; contrast(Name): a flat colour far from the character's
//   sample <image> <x> <y> […]                      → { rgba: [[r, g, b, a], …] }: pixels, not premultiplied (tests)
//   align <idle.png> <in> <out.png>                 → { w, h, iou, scale, dx, dy, method }: a pose cut out the same way, then
//                                                     scaled and moved to sit where idle sits, on idle's canvas, so a cross-fade
//                                                     doesn't jump. iou: how much of the two silhouettes overlap (1 = all)
//   thumb <bg.jpg> <character.png> <out.jpg> <w> <h> <top> <height>
//                                                   → { w, h }: the pick's small room: the art, the character standing in it
//                                                     (top and height as fractions of the thumbnail's height)
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

struct Fail: Error { let why: String }

func out(_ v: [String: Any]) {
  let d = try! JSONSerialization.data(withJSONObject: v, options: [.sortedKeys])
  print(String(data: d, encoding: .utf8)!)
}

func load(_ path: String) throws -> CGImage {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
        let img = CGImageSourceCreateImageAtIndex(src, 0, [kCGImageSourceShouldAllowFloat: false] as CFDictionary)
  else { throw Fail(why: "\(path) is not an image this Mac can read") }
  // the EXIF orientation, so a phone photo stands the right way up
  let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any]
  let o = (props?[kCGImagePropertyOrientation] as? UInt32) ?? 1
  return o == 1 ? img : try oriented(img, o)
}

func oriented(_ img: CGImage, _ o: UInt32) throws -> CGImage {
  let w = img.width, h = img.height
  let swap = o >= 5
  let ctx = rgba(swap ? h : w, swap ? w : h)
  var t = CGAffineTransform.identity
  let W = CGFloat(w), H = CGFloat(h)
  switch o {
  case 2: t = CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: W, ty: 0)
  case 3: t = CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: W, ty: H)
  case 4: t = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: H)
  case 5: t = CGAffineTransform(a: 0, b: -1, c: -1, d: 0, tx: H, ty: W)
  case 6: t = CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: W)
  case 7: t = CGAffineTransform(a: 0, b: 1, c: 1, d: 0, tx: 0, ty: 0)
  case 8: t = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: H, ty: 0)
  default: break
  }
  ctx.concatenate(t)
  ctx.draw(img, in: CGRect(x: 0, y: 0, width: W, height: H))
  return ctx.makeImage()!
}

// An RGBA8 premultiplied canvas. Its data's first row is the image's top row
func rgba(_ w: Int, _ h: Int) -> CGContext {
  let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  ctx.interpolationQuality = .high
  return ctx
}

final class Pixels {
  let w: Int, h: Int, ctx: CGContext, p: UnsafeMutablePointer<UInt8>
  init(_ img: CGImage, w: Int? = nil, h: Int? = nil) {
    self.w = w ?? img.width; self.h = h ?? img.height
    ctx = rgba(self.w, self.h)
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: self.w, height: self.h))
    p = ctx.data!.bindMemory(to: UInt8.self, capacity: self.w * self.h * 4)
  }
  init(w: Int, h: Int) {
    self.w = w; self.h = h; ctx = rgba(w, h)
    p = ctx.data!.bindMemory(to: UInt8.self, capacity: w * h * 4)
  }
  func a(_ x: Int, _ y: Int) -> UInt8 { p[(y * w + x) * 4 + 3] }
  var image: CGImage { ctx.makeImage()! }
  // multiply every channel (premultiplied, so colour and alpha together) by m, 0…1
  func mask(_ i: Int, _ m: Float) { for c in 0..<4 { p[i * 4 + c] = UInt8(min(255, max(0, Float(p[i * 4 + c]) * m)).rounded()) } }
}

func write(_ img: CGImage, _ path: String, jpeg: Bool) throws {
  let type = (jpeg ? UTType.jpeg : UTType.png).identifier as CFString
  guard let dst = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, type, 1, nil) else { throw Fail(why: "can't write \(path)") }
  CGImageDestinationAddImage(dst, img, jpeg ? [kCGImageDestinationLossyCompressionQuality: 0.86] as CFDictionary : nil)
  if !CGImageDestinationFinalize(dst) { throw Fail(why: "can't write \(path)") }
}

func scaled(_ img: CGImage, _ w: Int, _ h: Int) -> CGImage {
  if w == img.width && h == img.height { return img }
  let ctx = rgba(w, h)
  ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
  return ctx.makeImage()!
}

// How much of the image is see-through: true when the border is mostly clear (a cut-out), not when a few pixels are
func hasAlpha(_ px: Pixels) -> Bool {
  var clear = 0, n = 0
  let step = max(1, (px.w + px.h) / 800)
  for x in stride(from: 0, to: px.w, by: step) { n += 2; if px.a(x, 0) < 24 { clear += 1 }; if px.a(x, px.h - 1) < 24 { clear += 1 } }
  for y in stride(from: 0, to: px.h, by: step) { n += 2; if px.a(0, y) < 24 { clear += 1 }; if px.a(px.w - 1, y) < 24 { clear += 1 } }
  return Double(clear) / Double(max(n, 1)) > 0.5
}

// The box round what is solid (alpha over 24): x, y (top), w, h, or nil when nothing is
func bounds(_ px: Pixels, min a: UInt8 = 24) -> (Int, Int, Int, Int)? {
  var x0 = px.w, y0 = px.h, x1 = -1, y1 = -1
  for y in 0..<px.h { for x in 0..<px.w where px.a(x, y) > a { if x < x0 { x0 = x }; if x > x1 { x1 = x }; if y < y0 { y0 = y }; if y > y1 { y1 = y } } }
  return x1 < 0 ? nil : (x0, y0, x1 - x0 + 1, y1 - y0 + 1)
}

// The share of the top and side borders that is still solid: a cut-out that left its background shows as a high number.
// Not the bottom: a bust is cut there, and stands on the box's edge
func edgeSolid(_ px: Pixels) -> Double {
  var solid = 0, n = 0
  for x in 0..<px.w { n += 1; if px.a(x, 0) > 200 { solid += 1 } }
  for y in 0..<px.h { n += 2; if px.a(0, y) > 200 { solid += 1 }; if px.a(px.w - 1, y) > 200 { solid += 1 } }
  return Double(solid) / Double(max(n, 1))
}

// A face, if Vision finds one: [x, y (from the top), w, h] as fractions of the image. Drawn faces are found often, not always
func face(_ img: CGImage) -> [Double]? {
  let req = VNDetectFaceRectanglesRequest()
  try? VNImageRequestHandler(cgImage: img).perform([req])
  guard let f = req.results?.max(by: { $0.boundingBox.width < $1.boundingBox.width }) else { return nil }
  let b = f.boundingBox
  return [Double(b.minX), Double(1 - b.maxY), Double(b.width), Double(b.height)].map { ($0 * 1000).rounded() / 1000 }
}

// Vision's foreground mask (macOS 14): the subject, whatever the background, as a 0…1 alpha per pixel
func visionMask(_ img: CGImage) -> [Float]? {
  guard #available(macOS 14.0, *) else { return nil }
  let req = VNGenerateForegroundInstanceMaskRequest()
  let handler = VNImageRequestHandler(cgImage: img)
  guard (try? handler.perform([req])) != nil, let r = req.results?.first, !r.allInstances.isEmpty,
        let buf = try? r.generateScaledMaskForImage(forInstances: r.allInstances, from: handler) else { return nil }
  CVPixelBufferLockBaseAddress(buf, .readOnly)
  defer { CVPixelBufferUnlockBaseAddress(buf, .readOnly) }
  let w = CVPixelBufferGetWidth(buf), h = CVPixelBufferGetHeight(buf), row = CVPixelBufferGetBytesPerRow(buf)
  guard w == img.width, h == img.height, let base = CVPixelBufferGetBaseAddress(buf) else { return nil }
  var m = [Float](repeating: 0, count: w * h)
  let fmt = CVPixelBufferGetPixelFormatType(buf)
  for y in 0..<h {
    let line = base.advanced(by: y * row)
    for x in 0..<w {
      m[y * w + x] = fmt == kCVPixelFormatType_OneComponent8 ? Float(line.load(fromByteOffset: x, as: UInt8.self)) / 255 : line.load(fromByteOffset: x * 4, as: Float.self)
    }
  }
  return m
}

// The backdrop: the border's colour, flooded in from the edges while the colour stays near it, with a soft edge. On a flat
// backdrop (a white or green sheet) it cleans what Vision leaves (the sheet between curls) and stands in where Vision fails;
// on a photo there is no flat backdrop, and Vision does it alone
// nil when the border isn't one flat colour (under 90% of its top and sides near their median): then there is no backdrop to flood
func floodMask(_ px: Pixels) -> (mask: [Float], backdrop: (Float, Float, Float))? {
  let w = px.w, h = px.h
  var rs = [Int](), gs = [Int](), bs = [Int]()
  for x in stride(from: 0, to: w, by: max(1, w / 200)) { for y in [0] { let i = (y * w + x) * 4; rs.append(Int(px.p[i])); gs.append(Int(px.p[i + 1])); bs.append(Int(px.p[i + 2])) } }
  for y in stride(from: 0, to: h, by: max(1, h / 200)) { for x in [0, w - 1] { let i = (y * w + x) * 4; rs.append(Int(px.p[i])); gs.append(Int(px.p[i + 1])); bs.append(Int(px.p[i + 2])) } }
  let med = { (v: [Int]) -> Float in Float(v.sorted()[v.count / 2]) }
  let (br, bg, bb) = (med(rs), med(gs), med(bs))
  let dist = { (i: Int) -> Float in
    let dr = Float(px.p[i * 4]) - br, dg = Float(px.p[i * 4 + 1]) - bg, db = Float(px.p[i * 4 + 2]) - bb
    return (dr * dr + dg * dg + db * db).squareRoot()
  }
  let hard: Float = 34, soft: Float = 70
  var near = 0, ring = 0
  // the top and the sides: a bust is cut at the bottom edge, so the bottom is the character as often as the backdrop
  for x in 0..<w { ring += 1; if dist(x) <= hard { near += 1 } }
  for y in 0..<h { for x in [0, w - 1] { ring += 1; if dist(y * w + x) <= hard { near += 1 } } }
  if Double(near) / Double(max(ring, 1)) < 0.9 { return nil }
  var m = [Float](repeating: 1, count: w * h)
  var seen = [Bool](repeating: false, count: w * h)
  var stack = [Int]()
  // flooded in from the top and the sides; not the bottom, where a bust's white shirt may be cut by the edge
  for x in 0..<w { stack.append(x) }
  for y in 0..<h { stack.append(y * w); stack.append(y * w + w - 1) }
  while let i = stack.popLast() {
    if seen[i] { continue }
    seen[i] = true
    let d = dist(i)
    if d >= soft { continue }
    m[i] = d <= hard ? 0 : (d - hard) / (soft - hard)
    if d > hard { continue } // a soft pixel is the edge: don't flood past it
    let x = i % w, y = i / w
    if x > 0 { stack.append(i - 1) }; if x < w - 1 { stack.append(i + 1) }
    if y > 0 { stack.append(i - w) }; if y < h - 1 { stack.append(i + w) }
  }
  return (m, (br, bg, bb))
}

// How far each pixel's colour is from the backdrop's (0 the same, 441 black on white)
func distances(_ px: Pixels, _ b: (Float, Float, Float)) -> [Float] {
  (0..<(px.w * px.h)).map { i in
    let dr = Float(px.p[i * 4]) - b.0, dg = Float(px.p[i * 4 + 1]) - b.1, db = Float(px.p[i * 4 + 2]) - b.2
    return (dr * dr + dg * dg + db * db).squareRoot()
  }
}

// The 4-connected regions of the pixels where inside(i) holds, each a list of indices
func regions(_ w: Int, _ h: Int, _ inside: (Int) -> Bool) -> [[Int]] {
  var seen = [Bool](repeating: false, count: w * h), out = [[Int]](), stack = [Int]()
  for s in 0..<(w * h) where !seen[s] && inside(s) {
    var r = [Int]()
    seen[s] = true; stack.append(s)
    while let i = stack.popLast() {
      r.append(i)
      let x = i % w, y = i / w
      for (ok, j) in [(x > 0, i - 1), (x < w - 1, i + 1), (y > 0, i - w), (y < h - 1, i + w)] where ok && !seen[j] && inside(j) {
        seen[j] = true; stack.append(j)
      }
    }
    out.append(r)
  }
  return out
}

// The sheet in the gaps of the character's edge (between curls of hair, under an arm), which the flood didn't reach because
// the gap's mouth is a soft, half-pale pixel: from what is already cleared, at most 4% of the height deep, and only through
// pixels of the backdrop's colour, what is that colour goes, softly. So a gap that opens to the outside is cleared, and an
// area the character's outline encloses (a white robot's body drawn on white, the whites of the eyes, a white collar) is
// never reached: the outline's dark pixels stop it
func keyEdge(_ px: Pixels, _ m: inout [Float], _ d: [Float]) {
  let w = px.w, h = px.h, r = Int32(max(2, h / 25)), hard: Float = 40, soft: Float = 80
  var depth = [Int32](repeating: -1, count: w * h), queue = [Int]()
  for i in 0..<(w * h) where m[i] < 0.5 && d[i] < soft { depth[i] = 0; queue.append(i) }
  var head = 0
  while head < queue.count {
    let i = queue[head]; head += 1
    if depth[i] >= r { continue }
    let x = i % w, y = i / w
    for (ok, j) in [(x > 0, i - 1), (x < w - 1, i + 1), (y > 0, i - w), (y < h - 1, i + w)] where ok && depth[j] < 0 && d[j] < soft {
      depth[j] = depth[i] + 1; queue.append(j)
      m[j] = min(m[j], d[j] <= hard ? 0 : (d[j] - hard) / (soft - hard))
    }
  }
}

// A flat colour far from every colour in the character, for an image model to draw a pose on, so its cut-out is clean: of a
// few pure colours, the one whose nearest colour in the character (counting a colour only when it covers 0.2% of it) is
// farthest away
let CONTRASTS: [(String, String, (Float, Float, Float))] = [
  ("#00ff00", "bright green", (0, 255, 0)), ("#ff00ff", "magenta", (255, 0, 255)), ("#0000ff", "blue", (0, 0, 255)),
  ("#00ffff", "cyan", (0, 255, 255)), ("#ff0000", "red", (255, 0, 0)), ("#ffff00", "yellow", (255, 255, 0)),
]
func contrast(_ px: Pixels, _ m: [Float]) -> (String, String) {
  var bins = [Int](repeating: 0, count: 4096), total = 0
  for i in 0..<(px.w * px.h) where m[i] >= 0.5 {
    let a = Float(max(1, px.p[i * 4 + 3])) / 255
    let q = { (c: Int) -> Int in min(15, Int(Float(px.p[i * 4 + c]) / a) / 16) }
    bins[q(0) << 8 | q(1) << 4 | q(2)] += 1; total += 1
  }
  var best = (score: Float(-1), hex: CONTRASTS[0].0, name: CONTRASTS[0].1)
  for (hex, name, c) in CONTRASTS {
    var near = Float.infinity
    for (k, count) in bins.enumerated() where Double(count) >= 0.002 * Double(total) && count > 0 {
      let r = Float(k >> 8) * 16 + 8 - c.0, g = Float((k >> 4) & 15) * 16 + 8 - c.1, b = Float(k & 15) * 16 + 8 - c.2
      near = min(near, (r * r + g * g + b * b).squareRoot())
    }
    if near > best.score { best = (near, hex, name) }
  }
  return (best.hex, best.name)
}

struct Cut {
  let px: Pixels, method: String
  // backdrop: the flat backdrop's colour, when there was one. pale: the share of the character that is the backdrop's colour
  // (a white robot on white). holes: the share of what Vision called the character that was cleared anyway, in regions
  // bigger than a hair gap. contrast: a flat colour far from the character's, and its name, for the poses' backdrop
  var backdrop: String? = nil, pale = 0.0, holes = 0.0, contrast = ("#00ff00", "bright green")
}

// The character, lifted off its background and trimmed
func cut(_ img: CGImage, maxH: Int) throws -> Cut {
  let px = Pixels(img)
  var method = "own transparency", backdrop: String? = nil, pale = 0.0, holes = 0.0
  let n = px.w * px.h
  var m = [Float](repeating: 1, count: n)
  if !hasAlpha(px) {
    let vm = visionMask(img), flood = floodMask(px), fm = flood?.mask
    let d = flood.map { distances(px, $0.backdrop) }
    switch (vm, fm) {
    case let (v?, f?):
      // on a flat backdrop, what isn't the backdrop's colour is the character: if Vision left out more than 3% of it (a
      // drawing it reads as two things, a head and a coat), both are kept, so nothing of the character is lost
      var fg = 0, missed = 0
      for i in 0..<n where f[i] > 0.5 { fg += 1; if v[i] < 0.5 { missed += 1 } }
      // and what is the backdrop's colour and reaches the edge (the sheet showing between curls of hair, which Vision
      // counts as the character) is taken out of Vision's mask
      if Double(missed) > 0.03 * Double(max(fg, 1)) { m = f; method = "the border colour (Vision missed part of the character)" }
      else {
        m = (0..<n).map { min(v[$0], f[$0]) }; method = "Vision and the border colour"
        // a region of the backdrop's colour that the flood didn't reach is either a hole in the figure (the sheet between an
        // arm and the body, which Vision calls background) or the character's own fill (a white robot's body on white, which
        // Vision calls the character): decided for the whole region by what Vision says of most of it, so Vision's soft edge
        // doesn't eat into a fill
        for r in regions(px.w, px.h, { f[$0] >= 1 && d![$0] < 70 }) {
          let out = r.reduce(0) { $0 + (v[$1] < 0.5 ? 1 : 0) }
          if out * 2 < r.count { for i in r { m[i] = f[i] } }
        }
        // a drawn part Vision left out (an ear of line art: its outline and the white it encloses), joined to the character and
        // inked (a fifth of it dark), is the character's too. Not a soft shadow under the feet, which has no ink, nor a mark
        // apart from the character
        let big = max(16, (px.h / 25) * (px.h / 25))
        for r in regions(px.w, px.h, { f[$0] >= 0.5 && v[$0] < 0.5 }) where r.count >= big {
          let inked = r.reduce(0) { $0 + (d![$1] > 200 ? 1 : 0) }
          let joined = r.contains { i in
            let x = i % px.w, y = i / px.w
            return (x > 0 && v[i - 1] >= 0.5) || (x < px.w - 1 && v[i + 1] >= 0.5) || (y > 0 && v[i - px.w] >= 0.5) || (y < px.h - 1 && v[i + px.w] >= 0.5)
          }
          if joined && inked * 5 >= r.count { for i in r { m[i] = f[i] } }
        }
      }
    case let (v?, nil): m = v; method = "Vision"
    case let (nil, f?): m = f; method = "border colour"
    case (nil, nil): throw Fail(why: "the character's background couldn't be told apart from it (no Vision here, and the border isn't one flat colour): give a picture with a transparent or plain background")
    }
    if let d = d { keyEdge(px, &m, d) }
    // the faintest edge is dropped and the rest stretched, so no haze of backdrop is left round the hair
    for i in 0..<n { m[i] = min(1, max(0, (m[i] - 0.08) / 0.84)) }
    if let (br, bg, bb) = flood?.backdrop, let d = d {
      backdrop = String(format: "#%02x%02x%02x", Int(br), Int(bg), Int(bb))
      // how much of the character is the backdrop's own colour: a pale figure on a pale sheet is the risky case
      var solid = 0, near = 0
      for i in 0..<n where m[i] >= 0.99 { solid += 1; if d[i] < 70 { near += 1 } }
      pale = Double(near) / Double(max(solid, 1))
      // what Vision called the character and was cleared all the same, in regions bigger than a hair gap
      if let v = vm {
        let big = max(16, (px.h / 25) * (px.h / 25))
        var fg = 0
        for i in 0..<n where v[i] > 0.5 { fg += 1 }
        let lost = regions(px.w, px.h, { v[$0] > 0.5 && m[$0] < 0.5 }).filter { $0.count >= big }.reduce(0) { $0 + $1.count }
        holes = Double(lost) / Double(max(fg, 1))
      }
      // on a flat backdrop its colour is taken out of every soft edge pixel (a strand of hair was half hair, half white
      // sheet): the pixel keeps only the character's share, so no pale fringe shows against a dark room
      for i in 0..<n {
        let a = m[i]
        if a >= 1 { continue }
        for (c, b) in [(0, br), (1, bg), (2, bb)] { px.p[i * 4 + c] = UInt8(min(255 * a, max(0, Float(px.p[i * 4 + c]) - (1 - a) * b)).rounded()) }
        px.p[i * 4 + 3] = UInt8((255 * a).rounded())
      }
    } else { for i in 0..<n { px.mask(i, m[i]) } }
  } else { for i in 0..<n { m[i] = Float(px.p[i * 4 + 3]) / 255 } }
  let tint = contrast(px, m)
  guard let (x, y, w, h) = bounds(px) else { throw Fail(why: "nothing is left of the character after removing its background") }
  // a margin of 2% of the height round the character, so a soft edge is never cut
  let pad = max(2, h / 50)
  let cx = max(0, x - pad), cy = max(0, y - pad)
  let cw = min(px.w, x + w + pad) - cx, ch = min(px.h, y + h + pad) - cy
  let crop = px.image.cropping(to: CGRect(x: cx, y: cy, width: cw, height: ch))!
  let k = min(1, Double(maxH) / Double(ch))
  let tw = max(1, Int((Double(cw) * k).rounded())), th = max(1, Int((Double(ch) * k).rounded()))
  let r = { (v: Double) in (v * 1000).rounded() / 1000 }
  return Cut(px: Pixels(crop, w: tw, h: th), method: method, backdrop: backdrop, pale: r(pale), holes: r(holes), contrast: tint)
}

// A small grey mask of a canvas, for comparing silhouettes: n×n-ish, alpha 0…1
func smallMask(_ img: CGImage, _ w: Int, _ h: Int) -> [Float] {
  let px = Pixels(img, w: w, h: h)
  return (0..<(w * h)).map { Float(px.p[$0 * 4 + 3]) / 255 }
}
func iou(_ a: [Float], _ b: [Float]) -> Double {
  var i: Float = 0, u: Float = 0
  for k in 0..<a.count { i += min(a[k], b[k]); u += max(a[k], b[k]) }
  return u == 0 ? 0 : Double(i / u)
}

// A pose onto idle's canvas: its trimmed silhouette scaled to idle's height, then the scale and offset (a small search) that
// overlap idle's silhouette the most. A pose is the same figure with a different face or hand, so most of it should overlap
func align(_ idlePath: String, _ inPath: String, _ outPath: String) throws {
  let idle = try load(idlePath)
  let W = idle.width, H = idle.height
  let c = try cut(try load(inPath), maxH: H * 2)
  let pose = c.px, method = c.method
  guard let (ix, iy, iw, ih) = bounds(Pixels(idle)), let (px0, py0, pw, ph) = bounds(pose) else { throw Fail(why: "an empty silhouette") }
  let poseImg = pose.image.cropping(to: CGRect(x: px0, y: py0, width: pw, height: ph))!
  let base = Double(ih) / Double(ph)
  // the search runs on a small copy: 120 px tall
  let sh = 120, sw = max(1, Int((Double(W) / Double(H) * 120).rounded()))
  let target = smallMask(idle, sw, sh)
  let f = Double(sh) / Double(H)
  var best = (score: -1.0, s: 1.0, dx: 0.0, dy: 0.0)
  func place(_ s: Double, _ dx: Double, _ dy: Double, w: Int, h: Int, scale: Double) -> CGImage {
    let ctx = rgba(w, h)
    let dw = Double(pw) * base * s * scale, dh = Double(ph) * base * s * scale
    // standing where idle stands (its silhouette's bottom centre), then moved by dx, dy (fractions of the canvas); CG's y is up
    let k = Double(w) / Double(W)
    let x = (Double(ix) + Double(iw) / 2) * k - dw / 2 + dx * Double(w)
    let yTop = Double(iy + ih) * k - dh + dy * Double(h)
    ctx.draw(poseImg, in: CGRect(x: x, y: Double(h) - yTop - dh, width: dw, height: dh))
    return ctx.makeImage()!
  }
  for s in stride(from: 0.86, through: 1.14, by: 0.02) {
    for dx in stride(from: -0.2, through: 0.2, by: 0.01) {
      for dy in stride(from: -0.08, through: 0.08, by: 0.02) {
        let score = iou(target, smallMask(place(s, dx, dy, w: sw, h: sh, scale: f), sw, sh))
        if score > best.score { best = (score, s, dx, dy) }
      }
    }
  }
  let final = place(best.s, best.dx, best.dy, w: W, h: H, scale: 1)
  try write(final, outPath, jpeg: false)
  let r = { (v: Double) in (v * 1000).rounded() / 1000 }
  out(["w": W, "h": H, "iou": r(best.score), "scale": r(best.s * base), "dx": r(best.dx), "dy": r(best.dy), "method": method, "pale": c.pale, "holes": c.holes])
}

// The art's veil (the vignette's tint, docs/themes.md): the average of its darkest tenth, pressed down until it is a deep shade
// of that hue, so text over the vignette reads. light: the art's mean lightness 0…1. menuVeil: from the highlights where
// the menu screens' headings sit
func veil(_ img: CGImage) -> (String, Double, Double) {
  let k = 200.0 / Double(max(img.width, img.height))
  let w = max(1, Int(Double(img.width) * k)), h = max(1, Int(Double(img.height) * k))
  let px = Pixels(img, w: w, h: h)
  var lum = [(Double, Int)]()
  var total = 0.0
  for i in 0..<(w * h) {
    let l = (0.2126 * Double(px.p[i * 4]) + 0.7152 * Double(px.p[i * 4 + 1]) + 0.0722 * Double(px.p[i * 4 + 2])) / 255
    lum.append((l, i)); total += l
  }
  lum.sort { $0.0 < $1.0 }
  let n = max(1, lum.count / 10)
  var r = 0.0, g = 0.0, b = 0.0
  for (_, i) in lum.prefix(n) { r += Double(px.p[i * 4]); g += Double(px.p[i * 4 + 1]); b += Double(px.p[i * 4 + 2]) }
  r /= Double(n); g /= Double(n); b /= Double(n)
  // no channel over 0x1c: a deep tint of the art's own dark, never brighter than the built-ins' veils
  let top = max(r, g, b, 1), cap = 28.0
  let s = top > cap ? cap / top : 1
  let hex = String(format: "#%02x%02x%02x", Int(r * s), Int(g * s), Int(b * s))
  let mean = total / Double(w * h)
  // the menu screens' headings sit in the top 45% of the room, in light ink: the even veil they get is what takes that
  // part's light places (its 95th percentile, in relative luminance) down to 0.06, where the second ink (#b8ada1, the
  // intro lines under a heading) reads at 4.5:1. Capped at
  // 0.45, so the art still shows; a lantern brighter than that is the text's shadow's to deal with
  let lin = { (c: UInt8) -> Double in let v = Double(c) / 255; return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
  var upper = [Double]()
  for y in 0..<max(1, h * 45 / 100) {
    for x in 0..<w {
      let i = (y * w + x) * 4
      let r = 0.2126 * lin(px.p[i]), g = 0.7152 * lin(px.p[i + 1]), b = 0.0722 * lin(px.p[i + 2])
      upper.append(r + g + b)
    }
  }
  upper.sort()
  let hi = upper[min(upper.count - 1, upper.count * 95 / 100)]
  let menu = hi <= 0.06 ? 0 : min(0.45, ((1 - 0.06 / hi) * 100).rounded() / 100)
  return (hex, menu, (mean * 1000).rounded() / 1000)
}

// The art covering a w×h frame, anchored at the bottom centre, as the room draws it
func cover(_ img: CGImage, _ w: Int, _ h: Int, into ctx: CGContext) {
  let k = max(Double(w) / Double(img.width), Double(h) / Double(img.height))
  let dw = Double(img.width) * k, dh = Double(img.height) * k
  ctx.draw(img, in: CGRect(x: (Double(w) - dw) / 2, y: 0, width: dw, height: dh))
}

func thumb(_ bg: CGImage, _ ch: CGImage?, _ outPath: String, _ w: Int, _ h: Int, _ top: Double, _ height: Double) throws {
  let ctx = rgba(w, h)
  cover(bg, w, h, into: ctx)
  if let ch = ch {
    let dh = height * Double(h), dw = dh * Double(ch.width) / Double(ch.height)
    ctx.draw(ch, in: CGRect(x: (Double(w) - dw) / 2, y: Double(h) - top * Double(h) - dh, width: dw, height: dh))
  }
  try write(ctx.makeImage()!, outPath, jpeg: true)
}

let args = CommandLine.arguments
do {
  guard args.count >= 3 else { throw Fail(why: "usage: theme-image info|background|cutout|align|thumb …") }
  switch args[1] {
  case "info":
    let img = try load(args[2])
    let px = Pixels(img)
    let b = bounds(px)
    out(["w": img.width, "h": img.height, "alpha": hasAlpha(px), "bbox": b.map { [$0.0, $0.1, $0.2, $0.3] } ?? NSNull(), "face": face(img) ?? NSNull()])
  case "background":
    guard args.count == 8, let long = Int(args[4]), let tw = Int(args[6]), let th = Int(args[7]) else { throw Fail(why: "background <in> <out.jpg> <long> <thumb.jpg> <w> <h>") }
    let img = try load(args[2])
    let k = min(1, Double(long) / Double(max(img.width, img.height)))
    let w = Int((Double(img.width) * k).rounded()), h = Int((Double(img.height) * k).rounded())
    // JPEG has no alpha: a see-through art is laid on black first
    let ctx = rgba(w, h)
    ctx.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    let art = ctx.makeImage()!
    try write(art, args[3], jpeg: true)
    try thumb(art, nil, args[5], tw, th, 0, 0)
    let (hex, menu, light) = veil(art)
    out(["w": w, "h": h, "veil": hex, "menuVeil": menu, "light": light])
  case "cutout":
    guard args.count == 5, let maxH = Int(args[4]) else { throw Fail(why: "cutout <in> <out.png> <max h>") }
    let img = try load(args[2])
    let c = try cut(img, maxH: maxH)
    let done = c.px.image
    try write(done, args[3], jpeg: false)
    let r = { (v: Double) in (v * 1000).rounded() / 1000 }
    out(["w": c.px.w, "h": c.px.h, "method": c.method, "face": face(done) ?? NSNull(), "edge": r(edgeSolid(c.px)),
         "backdrop": c.backdrop ?? NSNull(), "pale": c.pale, "holes": c.holes, "contrast": c.contrast.0, "contrastName": c.contrast.1])
  case "sample":
    guard args.count >= 5, args.count % 2 == 1 else { throw Fail(why: "sample <image> <x> <y> [<x> <y> …]") }
    let px = Pixels(try load(args[2]))
    var at = [[Int]]()
    for k in stride(from: 3, to: args.count, by: 2) {
      guard let x = Int(args[k]), let y = Int(args[k + 1]), x >= 0, y >= 0, x < px.w, y < px.h else { throw Fail(why: "\(args[k]),\(args[k + 1]) is not in the image") }
      let i = (y * px.w + x) * 4, a = Int(px.p[i + 3])
      // the colour as drawn, not premultiplied
      at.append((0..<3).map { a == 0 ? 0 : min(255, Int((Double(px.p[i + $0]) * 255 / Double(a)).rounded())) } + [a])
    }
    out(["rgba": at])
  case "align":
    guard args.count == 5 else { throw Fail(why: "align <idle.png> <in> <out.png>") }
    try align(args[2], args[3], args[4])
  case "thumb":
    guard args.count == 9, let w = Int(args[5]), let h = Int(args[6]), let top = Double(args[7]), let height = Double(args[8]) else { throw Fail(why: "thumb <bg> <character> <out.jpg> <w> <h> <top> <height>") }
    try thumb(try load(args[2]), try load(args[3]), args[4], w, h, top, height)
    out(["w": w, "h": h])
  default: throw Fail(why: "no command \(args[1])")
  }
} catch let e as Fail {
  FileHandle.standardError.write((e.why + "\n").data(using: .utf8)!)
  exit(1)
} catch {
  FileHandle.standardError.write(("\(error)\n").data(using: .utf8)!)
  exit(1)
}
