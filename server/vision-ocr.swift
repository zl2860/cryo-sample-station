import Foundation
import Vision
import ImageIO
let data = FileHandle.standardInput.readDataToEndOfFile()
do {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = false
    let handler = VNImageRequestHandler(data: data, options: [:])
    try handler.perform([request])
    let lines = (request.results ?? []).compactMap { observation -> [String: Any]? in
        guard let first = observation.topCandidates(1).first else { return nil }
        return ["text": first.string, "confidence": first.confidence, "alternatives": observation.topCandidates(3).map { $0.string }]
    }
    let result: [String: Any] = ["engine": "Apple Vision", "lines": lines, "requiresConfirmation": true]
    let output = try JSONSerialization.data(withJSONObject: result)
    FileHandle.standardOutput.write(output)
} catch {
    FileHandle.standardError.write(Data(error.localizedDescription.utf8))
    exit(1)
}
