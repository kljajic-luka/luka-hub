import XCTest

@testable import SottoCore

@MainActor
final class OneModelTests: XCTestCase {
  /// Stands for the memory of the process: how many models are in it, and how many there were at once.
  private actor Memory {
    private(set) var now = 0
    private(set) var most = 0
    private(set) var loads = 0
    private var fails: Int

    init(fails: Int = 0) { self.fails = fails }

    func open() async -> Bool {
      loads += 1
      now += 1
      most = max(most, now)
      try? await Task.sleep(for: .milliseconds(30))
      guard fails > 0 else { return true }
      fails -= 1
      now -= 1
      return false
    }
    func close() async {
      try? await Task.sleep(for: .milliseconds(10))
      now = 0
    }
  }

  private func model(in memory: Memory) -> OneModel {
    OneModel(open: { await memory.open() }, close: { await memory.close() })
  }

  /// Two keyboards that overlap, as iOS shows them, each asking for the model.
  private func most(_ first: OneModel, _ second: OneModel, in memory: Memory) async -> Int {
    async let one = first.load()
    async let two = second.load()
    _ = await (one, two)
    return await memory.most
  }

  func testTwoKeyboardsShareOneLoad() async {
    let memory = Memory()
    let shared = model(in: memory)
    let most = await most(shared, shared, in: memory)
    XCTAssertEqual(most, 1)
    XCTAssertTrue(shared.isReady)
    await shared.load()
    let loads = await memory.loads
    XCTAssertEqual(loads, 1)

    // Planted: a model for each keyboard, as the first version had it.
    let split = Memory()
    let both = await self.most(model(in: split), model(in: split), in: split)
    XCTAssertEqual(both, 2)
  }

  func testALoadThatFailedIsTriedAgain() async {
    let memory = Memory(fails: 1)
    let shared = model(in: memory)
    let first = await shared.load()
    XCTAssertFalse(first)
    XCTAssertFalse(shared.isReady)
    let second = await shared.load()
    XCTAssertTrue(second)
  }

  func testMemoryIsNotGivenBackWhileATakeIsRead() async {
    let memory = Memory()
    let shared = model(in: memory)
    await shared.use { ready in
      XCTAssertTrue(ready)
      shared.unload()
      XCTAssertTrue(shared.isReady)
      try? await Task.sleep(for: .milliseconds(30))
      let there = await memory.now
      XCTAssertEqual(there, 1)
    }
    shared.unload()
    XCTAssertFalse(shared.isReady)
  }

  func testAnUnloadAndTheNextLoadDoNotOverlap() async {
    let memory = Memory()
    let shared = model(in: memory)
    // iOS warns while the first load still runs, and he presses the pill right after.
    let first = Task { await shared.load() }
    await Task.yield()
    shared.unload()
    let ready = await shared.load()
    _ = await first.value
    XCTAssertTrue(ready)
    XCTAssertTrue(shared.isReady)
    let (most, there) = await (memory.most, memory.now)
    XCTAssertEqual(most, 1)
    XCTAssertEqual(there, 1, "what he asked for last is what is there")
  }

  func testALoadThatIsNoLongerWantedIsNotReady() async {
    let memory = Memory()
    let shared = model(in: memory)
    let first = Task { await shared.load() }
    await Task.yield()
    shared.unload()
    _ = await first.value
    XCTAssertFalse(shared.isReady)
  }
}
