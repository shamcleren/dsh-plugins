import Foundation

let service = URL(string: "http://127.0.0.1:3081")!
precondition(NativeBridgePolicy.allows(scheme: "http", host: "127.0.0.1", port: 3081, serviceURL: service))
precondition(!NativeBridgePolicy.allows(scheme: "http", host: "127.0.0.1", port: 3080, serviceURL: service))
precondition(!NativeBridgePolicy.allows(scheme: "https", host: "127.0.0.1", port: 3081, serviceURL: service))
precondition(!NativeBridgePolicy.allows(scheme: "http", host: "localhost", port: 3081, serviceURL: service))
precondition(!NativeBridgePolicy.allows(scheme: "http", host: "127.0.0.1", port: 3081, serviceURL: nil))
let custom = URL(string: "http://127.0.0.1:3082")!
precondition(NativeBridgePolicy.allows(scheme: "http", host: "127.0.0.1", port: 3082, serviceURL: custom))
precondition(!NativeBridgePolicy.allows(scheme: "http", host: "127.0.0.1", port: 3081, serviceURL: custom))
precondition(ExternalOAuthPolicy.allows(URL(string: "https://git.corp.example/oauth/authorize?client_id=test")!))
precondition(ExternalOAuthPolicy.allows(URL(string: "https://github.com/login/oauth/authorize?client_id=test")!))
precondition(!ExternalOAuthPolicy.allows(URL(string: "https://gitlab.example.com/oauth/authorize")!))
precondition(!ExternalOAuthPolicy.allows(URL(string: "http://git.corp.example/oauth/authorize")!))
precondition(!ExternalOAuthPolicy.allows(URL(string: "https://127.0.0.1/oauth/authorize")!))
precondition(!ExternalOAuthPolicy.allows(URL(string: "https://user:pass@git.corp.example/oauth/authorize")!))
precondition(!ExternalOAuthPolicy.allows(URL(string: "https://git.corp.example/settings")!))
print("Native bridge origin isolation verified")
