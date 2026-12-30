import SwiftUI
import VisionKit
struct DocumentScanner:UIViewControllerRepresentable {
    var onComplete:([UIImage])->Void
    func makeCoordinator()->Coordinator {Coordinator(onComplete)}
    func makeUIViewController(context:Context)->VNDocumentCameraViewController {
        let controller=VNDocumentCameraViewController();controller.delegate=context.coordinator;return controller
    }
    func updateUIViewController(_ controller:VNDocumentCameraViewController,context:Context){}
    final class Coordinator:NSObject,VNDocumentCameraViewControllerDelegate {
        var onComplete:([UIImage])->Void
        init(_ completion:@escaping([UIImage])->Void){onComplete=completion}
        func documentCameraViewControllerDidCancel(_ controller:VNDocumentCameraViewController){onComplete([])}
        func documentCameraViewController(_ controller:VNDocumentCameraViewController,didFailWithError error:Error){onComplete([])}
        func documentCameraViewController(_ controller:VNDocumentCameraViewController,didFinishWith scan:VNDocumentCameraScan){
            onComplete((0..<scan.pageCount).map{scan.imageOfPage(at:$0)})
        }
    }
}
struct PhotoCapture:UIViewControllerRepresentable {
    var onComplete:([UIImage])->Void
    func makeCoordinator()->Coordinator{Coordinator(onComplete)}
    func makeUIViewController(context:Context)->UIImagePickerController{
        let controller=UIImagePickerController();controller.sourceType = .camera;controller.allowsEditing=true;controller.delegate=context.coordinator;return controller
    }
    func updateUIViewController(_ controller:UIImagePickerController,context:Context){}
    final class Coordinator:NSObject,UINavigationControllerDelegate,UIImagePickerControllerDelegate {
        var onComplete:([UIImage])->Void
        init(_ completion:@escaping([UIImage])->Void){onComplete=completion}
        func imagePickerControllerDidCancel(_ picker:UIImagePickerController){onComplete([])}
        func imagePickerController(_ picker:UIImagePickerController,didFinishPickingMediaWithInfo info:[UIImagePickerController.InfoKey:Any]){
            onComplete(((info[.editedImage] ?? info[.originalImage]) as? UIImage).map{[$0]} ?? [])
        }
    }
}
struct PairingScanner:UIViewControllerRepresentable {
    var onComplete:(String)->Void
    func makeCoordinator()->Coordinator{Coordinator(onComplete)}
    func makeUIViewController(context:Context)->DataScannerViewController {
        let controller=DataScannerViewController(recognizedDataTypes:[.barcode(symbologies:[.qr])])
        controller.delegate=context.coordinator
        DispatchQueue.main.async {try? controller.startScanning()}
        return controller
    }
    func updateUIViewController(_ controller:DataScannerViewController,context:Context){}
    final class Coordinator:NSObject,DataScannerViewControllerDelegate {
        var onComplete:(String)->Void
        init(_ completion:@escaping(String)->Void){onComplete=completion}
        func dataScanner(_ scanner:DataScannerViewController,didAdd addedItems:[RecognizedItem],allItems:[RecognizedItem]){
            for case .barcode(let barcode) in addedItems {
                if let value=barcode.payloadStringValue {scanner.stopScanning();onComplete(value);return}
            }
        }
    }
}
