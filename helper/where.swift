// Prints where this Mac is, from Location Services, as one line of JSON:
// {"latitude":54.79,"longitude":-7.49,"name":"Strabane, GB"}
// Coordinates are rounded to two places (about a kilometre): plenty for the
// weather, and all that leaves the machine. Exits 1, with a reason on stderr,
// when permission is refused, no fix comes, or it waits over a minute.
// Runs inside WeatherSkyLocation.app (see locate.sh): macOS asks a person for
// location permission only on behalf of an app with its own Info.plist.
import CoreLocation
import Foundation

final class Finder: NSObject, CLLocationManagerDelegate {
  let manager = CLLocationManager()
  var isDone = false

  override init() {
    super.init()
    manager.delegate = self
    manager.desiredAccuracy = kCLLocationAccuracyKilometer
  }

  func start() {
    switch manager.authorizationStatus {
    case .denied, .restricted: fail("denied")
    case .notDetermined: manager.requestWhenInUseAuthorization()
    default: manager.startUpdatingLocation()
    }
  }

  // Waits for the person's answer before asking for a fix: asked earlier, it fails as denied.
  func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
    switch m.authorizationStatus {
    case .denied, .restricted: fail("denied")
    case .notDetermined: break
    default: m.startUpdatingLocation()
    }
  }

  func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard !isDone, let found = locations.last else { return }
    isDone = true
    m.stopUpdatingLocation()
    let latitude = (found.coordinate.latitude * 100).rounded() / 100
    let longitude = (found.coordinate.longitude * 100).rounded() / 100
    CLGeocoder().reverseGeocodeLocation(CLLocation(latitude: latitude, longitude: longitude)) { marks, _ in
      let mark = marks?.first
      let name = [mark?.locality ?? mark?.subAdministrativeArea, mark?.isoCountryCode]
        .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
      let quoted = String(data: try! JSONEncoder().encode(name), encoding: .utf8)!
      print(String(format: "{\"latitude\":%.2f,\"longitude\":%.2f,\"name\":%@}", latitude, longitude, quoted))
      exit(0)
    }
  }

  func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
    let code = (error as NSError).code
    // No fix yet, or still waiting on the person's answer: keep waiting.
    if code == CLError.Code.locationUnknown.rawValue || m.authorizationStatus == .notDetermined { return }
    fail(code == CLError.Code.denied.rawValue ? "denied" : "error \(code)")
  }

  func fail(_ why: String) {
    FileHandle.standardError.write((why + "\n").data(using: .utf8)!)
    exit(1)
  }
}

let finder = Finder()
finder.start()
DispatchQueue.main.asyncAfter(deadline: .now() + 60) { finder.fail("timed out") }
RunLoop.main.run()
