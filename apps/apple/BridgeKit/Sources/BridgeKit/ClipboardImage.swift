import Foundation
import ImageIO
import UniformTypeIdentifiers
import UIKit

public enum ClipboardImage {
    public static let maxPixels=36_000_000
    public static let maxBytes=20_971_520

    private static func dimensions(_ source:CGImageSource) throws -> (Int,Int) {
        guard let info=CGImageSourceCopyPropertiesAtIndex(source,0,nil) as? [CFString:Any],
              let width=info[kCGImagePropertyPixelWidth] as? Int,
              let height=info[kCGImagePropertyPixelHeight] as? Int,
              width>0,height>0,width<=100000,height<=100000 else {throw DeliveryFailure.invalid}
        return (width,height)
    }

    public static func validate(_ url:URL) throws {
        guard let count=try url.resourceValues(forKeys:[.fileSizeKey]).fileSize,count<=maxBytes else {throw DeliveryFailure.tooLarge}
        guard let source=CGImageSourceCreateWithURL(url as CFURL,nil),CGImageSourceGetType(source) as String? == UTType.png.identifier else {throw DeliveryFailure.invalid}
        let (width,height)=try dimensions(source)
        guard width*height<=maxPixels else {throw DeliveryFailure.tooLarge}
        guard CGImageSourceCreateThumbnailAtIndex(source,0,[
            kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceThumbnailMaxPixelSize:128
        ] as CFDictionary) != nil,CGImageSourceGetStatusAtIndex(source,0) == .statusComplete else {throw DeliveryFailure.invalid}
    }

    public static func decode(_ data:Data, limit:Int, reduce:Bool) throws -> UIImage {
        guard let source=CGImageSourceCreateWithData(data as CFData,[kCGImageSourceShouldCache:false] as CFDictionary) else {throw DeliveryFailure.invalid}
        let (width,height)=try dimensions(source)
        guard reduce || width*height<=limit else {throw DeliveryFailure.tooLarge}
        let scale=min(1.0,sqrt(Double(limit)/Double(width*height)))
        let longestEdge=max(1,Int(Double(max(width,height))*scale))
        let options:[CFString:Any]=[kCGImageSourceCreateThumbnailFromImageAlways:true,
            kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceThumbnailMaxPixelSize:longestEdge,
            kCGImageSourceShouldCacheImmediately:true]
        guard let image=CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary) else {throw DeliveryFailure.invalid}
        return UIImage(cgImage:image)
    }

    public static func png(_ image:UIImage, reduce:Bool=false) throws -> Data {
        var size=CGSize(width:image.size.width*image.scale,height:image.size.height*image.scale)
        guard size.width>0,size.height>0 else {throw DeliveryFailure.invalid}
        if !reduce && size.width*size.height>CGFloat(maxPixels) {throw DeliveryFailure.tooLarge}
        let format=UIGraphicsImageRendererFormat()
        format.scale=1
        format.opaque=false
        let ratio=min(1,sqrt(CGFloat(maxPixels)/(size.width*size.height)))
        size=CGSize(width:floor(size.width*ratio),height:floor(size.height*ratio))
        for _ in 0..<8 {
            if size.width<1 || size.height<1 {break}
            let data:Data?=autoreleasepool {
                if !reduce && image.imageOrientation == .up {return image.pngData()}
                return UIGraphicsImageRenderer(size:size,format:format).pngData { _ in
                    image.draw(in:CGRect(origin:.zero,size:size))
                }
            }
            guard let data else {throw DeliveryFailure.invalid}
            if data.count<=maxBytes {return data}
            if !reduce {break}
            size=CGSize(width:floor(size.width*0.75),height:floor(size.height*0.75))
        }
        throw DeliveryFailure.tooLarge
    }
}
