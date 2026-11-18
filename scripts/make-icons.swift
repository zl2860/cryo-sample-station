import AppKit
for size in [192, 512] {
 let image = NSImage(size: NSSize(width: size, height: size))
 image.lockFocus()
 NSColor(srgbRed: 11/255, green: 20/255, blue: 35/255, alpha: 1).setFill()
 NSBezierPath(rect: NSRect(x: 0, y: 0, width: size, height: size)).fill()
 for (i, point) in [(41,41),(105,41),(41,105),(105,105)].enumerated() {
  (i == 3 ? NSColor(srgbRed:46/255,green:115/255,blue:150/255,alpha:1) : NSColor(srgbRed:112/255,green:225/255,blue:250/255,alpha:1)).setFill()
  let factor=Double(size)/192
  NSBezierPath(roundedRect:NSRect(x:Double(point.0)*factor,y:Double(point.1)*factor,width:46*factor,height:46*factor),xRadius:12*factor,yRadius:12*factor).fill()
 }
 image.unlockFocus()
 let rep=NSBitmapImageRep(data:image.tiffRepresentation!)!
 try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"public/icon-\(size).png"))
}
let image=NSImage(size:NSSize(width:600,height:200));image.lockFocus();NSColor.white.setFill();NSBezierPath(rect:NSRect(x:0,y:0,width:600,height:200)).fill();("00127-A" as NSString).draw(at:NSPoint(x:30,y:65),withAttributes:[.font:NSFont.monospacedSystemFont(ofSize:85,weight:.medium),.foregroundColor:NSColor.black]);image.unlockFocus();let rep=NSBitmapImageRep(data:image.tiffRepresentation!)!;try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:"artifacts/ocr-test.png"))
