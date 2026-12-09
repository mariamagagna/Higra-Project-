package higra.api.com.higra.web;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

@RestController
@RequestMapping("/api/equipment")
public class EquipmentController {

    public record Equipment(
        String id,
        String name,
        String summary,
        String description,
        int health,
        int flow,
        double pressure,
        int temp,
        String image,
        List<Integer> trend,
        String historyNote,
        String model,
        double latitude,
        double longitude,
        boolean exampleLocation,
        List<Maintenance> maintenance,
        List<WorkOrder> workOrders
    ) {
        public Equipment {
            maintenance = maintenance == null ? List.of() : List.copyOf(maintenance);
            workOrders = workOrders == null ? List.of() : List.copyOf(workOrders);
        }

        Equipment withRecords(List<Maintenance> entries, List<WorkOrder> orders) {
            return new Equipment(id, name, summary, description, health, flow, pressure, temp,
                image, trend, historyNote, model, latitude, longitude, exampleLocation, entries, orders);
        }
    }

    public record Service(LocalDate date, String description, LocalDate nextReview) {}
    public record Maintenance(UUID id, LocalDate date, String description, LocalDate nextReview) {}
    public record OrderRequest(String task, String assignee, LocalDate due) {}
    public record WorkOrder(UUID id, OrderRequest request, LocalDate openedOn, LocalDate startedOn) {}

    private static final String HISTORY_NOTE =
        "Histórico ilustrativo compartilhado: base SAAE Linhares, junho de 2026. "
        + "Não representa medições deste modelo de equipamento.";

    public record Registration(String name, String model, Double latitude, Double longitude) {}

    private final Path directory;
    private final JsonMapper json;

    public EquipmentController(@Value("${higra.registry:cadastros}") String directory, JsonMapper json) {
        this.directory = Path.of(directory).toAbsolutePath();
        this.json = json;
    }

    private static final List<Equipment> MODELS = List.of(
        new Equipment("anfibia", "Bomba Anfíbia", "Captação e recalque de água",
            "Equipamento para captação, transferência e recalque de água.",
            92, 120, 2.5, 28, "/assets/anfibia.svg",
            List.of(87, 89, 90, 89, 92, 91, 92), HISTORY_NOTE, "anfibia", -19.403, -40.065, true, List.of(), List.of()),
        new Equipment("submersa", "Bomba Submersa", "Poços e reservatórios",
            "Equipamento submerso para poços e reservatórios.",
            76, 85, 3.1, 32, "/assets/submersa.svg",
            List.of(83, 81, 80, 79, 78, 77, 76), HISTORY_NOTE, "submersa", -19.380, -40.079, true, List.of(), List.of()),
        new Equipment("aerador", "Aerador", "Aeração de tanques",
            "Sistema de aeração de tanques e reservatórios.",
            62, 60, 1.8, 36, "/assets/aerador.svg",
            List.of(72, 71, 70, 67, 65, 63, 62), HISTORY_NOTE, "aerador", -19.395, -40.089, true, List.of(), List.of()),
        new Equipment("tga", "TGA", "Transferência de água",
            "Conjunto para transferência e circulação de água.",
            88, 95, 2.9, 30, "/assets/tga.svg",
            List.of(83, 85, 84, 86, 87, 89, 88), HISTORY_NOTE, "tga", -19.414, -40.073, true, List.of(), List.of())
    );

    @GetMapping
    public synchronized List<Equipment> list() throws IOException {
        var items = new ArrayList<>(MODELS);
        if (Files.notExists(directory)) return items;
        try (var files = Files.newDirectoryStream(directory, "*.json")) {
            for (Path file : files) {
                items.add(json.readValue(Files.readAllBytes(file), Equipment.class));
            }
        }
        return items;
    }

    @PostMapping(consumes = "application/json")
    @ResponseStatus(HttpStatus.CREATED)
    public synchronized Equipment create(@RequestBody Registration input) throws IOException {
        Equipment item = fromRegistration(UUID.randomUUID().toString(), input);
        Files.createDirectories(directory);
        return save(item);
    }

    @PutMapping(value = "/{id}", consumes = "application/json")
    public synchronized Equipment update(@PathVariable String id, @RequestBody Registration input) throws IOException {
        Equipment current = registeredEquipment(id);
        return save(fromRegistration(current.id(), input).withRecords(current.maintenance(), current.workOrders()));
    }

    @PutMapping(value = "/{id}/maintenance/{entryId}", consumes = "application/json")
    public synchronized Equipment recordService(@PathVariable String id, @PathVariable UUID entryId,
            @RequestBody Service input) throws IOException {
        Equipment current = registeredEquipment(id);
        if (current.workOrders().stream().anyMatch(order -> order.id().equals(entryId))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Use a conclusão da ordem de serviço.");
        }
        return appendService(current, entryId, input);
    }

    private Equipment appendService(Equipment current, UUID entryId, Service input) throws IOException {
        var entry = validatedService(entryId, input);
        for (Maintenance saved : current.maintenance()) {
            if (saved.id().equals(entryId)) {
                if (saved.equals(entry)) return current;
                throw new ResponseStatusException(HttpStatus.CONFLICT, "O registro já foi salvo com outros dados.");
            }
        }
        var entries = new ArrayList<>(current.maintenance());
        entries.add(entry);
        return save(current.withRecords(entries, current.workOrders()));
    }

    private OrderRequest validateOrder(OrderRequest request) {
        if (request == null || request.task() == null || request.task().isBlank() || request.task().length() > 600
                || request.assignee() == null || request.assignee().isBlank() || request.assignee().length() > 100
                || request.due() == null || request.due().getYear() < 1 || request.due().getYear() > 9999) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Confira a tarefa, o responsável e o prazo.");
        }
        return new OrderRequest(request.task().strip(), request.assignee().strip(), request.due());
    }

    @PutMapping("/{id}/orders/{orderId}")
    public synchronized Equipment openOrder(@PathVariable String id, @PathVariable UUID orderId,
            @RequestBody OrderRequest input) throws IOException {
        Equipment pump = registeredEquipment(id);
        var request = validateOrder(input);
        for (var order : pump.workOrders()) {
            if (order.id().equals(orderId)) {
                if (order.request().equals(request)) return pump;
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Esta ordem já existe.");
            }
        }
        if (pump.maintenance().stream().anyMatch(entry -> entry.id().equals(orderId))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Identificador já utilizado.");
        }
        var orders = new ArrayList<>(pump.workOrders());
        orders.add(new WorkOrder(orderId, request, LocalDate.now(), null));
        return save(pump.withRecords(pump.maintenance(), orders));
    }

    private WorkOrder findOrder(Equipment pump, UUID orderId) {
        return pump.workOrders().stream().filter(order -> order.id().equals(orderId)).findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ordem não encontrada."));
    }

    @PutMapping("/{id}/orders/{orderId}/start")
    public synchronized Equipment startOrder(@PathVariable String id, @PathVariable UUID orderId) throws IOException {
        Equipment pump = registeredEquipment(id);
        WorkOrder order = findOrder(pump, orderId);
        if (order.startedOn() != null) return pump;
        var orders = new ArrayList<>(pump.workOrders());
        orders.set(orders.indexOf(order), new WorkOrder(orderId, order.request(), order.openedOn(), LocalDate.now()));
        return save(pump.withRecords(pump.maintenance(), orders));
    }

    @PutMapping("/{id}/orders/{orderId}/finish")
    public synchronized Equipment finishOrder(@PathVariable String id, @PathVariable UUID orderId,
            @RequestBody Service input) throws IOException {
        Equipment pump = registeredEquipment(id);
        WorkOrder order = findOrder(pump, orderId);
        if (order.startedOn() == null) throw new ResponseStatusException(HttpStatus.CONFLICT, "Inicie a ordem primeiro.");
        if (input.date() == null || input.date().isBefore(order.startedOn())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Confira a data da conclusão.");
        }
        // O lançamento com o ID da ordem registra a conclusão e o serviço na mesma gravação.
        return appendService(pump, orderId, input);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public synchronized void delete(@PathVariable String id) throws IOException {
        Equipment current = registeredEquipment(id);
        Files.delete(directory.resolve(current.id() + ".json"));
    }

    private Equipment registeredEquipment(String id) throws IOException {
        Equipment item = detail(id);
        if (item.exampleLocation()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Este ponto faz parte dos exemplos do mapa.");
        }
        return item;
    }

    private Maintenance validatedService(UUID entryId, Service input) {
        String description = input.description() == null ? "" : input.description().strip();
        if (entryId == null || description.isEmpty() || description.length() > 600 || input.date() == null
                || input.date().isAfter(LocalDate.now()) || input.date().getYear() < 1
                || (input.nextReview() != null && (input.nextReview().isBefore(input.date())
                    || input.nextReview().getYear() > 9999))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Confira o serviço e as datas da manutenção.");
        }
        return new Maintenance(entryId, input.date(), description, input.nextReview());
    }

    public record PumpBackup(UUID id, Registration registration, List<Maintenance> maintenance, List<WorkOrder> workOrders) {}
    public record Backup(String format, int version, List<PumpBackup> pumps) {}
    public record Preview(List<String> newIds, int skipped, long services) {}
    public record Restore(Backup backup, List<String> newIds) {}

    @GetMapping("/backup")
    public synchronized Backup exportBackup() throws IOException {
        var pumps = list().stream().filter(item -> !item.exampleLocation()).map(item ->
            new PumpBackup(UUID.fromString(item.id()), new Registration(item.name(), item.model(),
                item.latitude(), item.longitude()), item.maintenance(), item.workOrders())).toList();
        return new Backup("higra-cadastros", 2, pumps);
    }

    private List<Equipment> missingPumps(Backup backup) throws IOException {
        if (backup == null || !"higra-cadastros".equals(backup.format()) || (backup.version() != 1 && backup.version() != 2)
                || backup.pumps() == null) throw invalidBackup();
        var existing = new HashSet<String>();
        for (Equipment pump : list()) existing.add(pump.id());
        var seen = new HashSet<UUID>();
        var missing = new ArrayList<Equipment>();
        for (PumpBackup row : backup.pumps()) {
            if (row == null || row.id() == null || !seen.add(row.id()) || row.registration() == null
                    || row.maintenance() == null) throw invalidBackup();
            var pump = fromRegistration(row.id().toString(), row.registration());
            var serviceIds = new HashSet<UUID>();
            var history = new ArrayList<Maintenance>();
            for (Maintenance entry : row.maintenance()) {
                if (entry == null || !serviceIds.add(entry.id())) throw invalidBackup();
                history.add(validatedService(entry.id(), new Service(entry.date(), entry.description(), entry.nextReview())));
            }
            List<WorkOrder> orders = row.workOrders();
            if (orders == null && backup.version() == 1) orders = List.of();
            if (orders == null) throw invalidBackup();
            var orderIds = new HashSet<UUID>();
            for (var order : orders) {
                if (order == null || order.id() == null || !orderIds.add(order.id()) || order.openedOn() == null
                        || order.openedOn().isAfter(LocalDate.now()) || order.openedOn().getYear() < 1) throw invalidBackup();
                validateOrder(order.request());
                if (order.startedOn() != null && (order.startedOn().isBefore(order.openedOn())
                        || order.startedOn().isAfter(LocalDate.now()))) throw invalidBackup();
                for (var entry : history) {
                    if (entry.id().equals(order.id()) && (order.startedOn() == null
                            || entry.date().isBefore(order.startedOn()))) throw invalidBackup();
                }
            }
            if (!existing.contains(pump.id())) missing.add(pump.withRecords(history, orders));
        }
        return missing;
    }

    private ResponseStatusException invalidBackup() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "Arquivo de backup inválido.");
    }

    private Preview summary(Backup backup, List<Equipment> missing) {
        return new Preview(missing.stream().map(Equipment::id).toList(), backup.pumps().size() - missing.size(),
            missing.stream().mapToLong(pump -> pump.maintenance().size()).sum());
    }

    @PostMapping(value = "/backup/preview", consumes = "application/json")
    public synchronized Preview preview(@RequestBody Backup backup) throws IOException {
        return summary(backup, missingPumps(backup));
    }

    @PostMapping(value = "/backup/restore", consumes = "application/json")
    public synchronized Preview restore(@RequestBody Restore request) throws IOException {
        var missing = missingPumps(request.backup());
        var result = summary(request.backup(), missing);
        if (!result.newIds().equals(request.newIds())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Confira a prévia novamente.");
        }
        if (missing.isEmpty()) return result;
        Files.createDirectories(directory);
        var restored = new ArrayList<Path>();
        try {
            for (Equipment pump : missing) {
                save(pump);
                restored.add(directory.resolve(pump.id() + ".json"));
            }
        } catch (IOException failure) {
            for (Path file : restored) Files.deleteIfExists(file);
            throw failure;
        }
        return result;
    }

    private Equipment fromRegistration(String id, Registration input) {
        String name = input.name() == null ? "" : input.name().strip();
        if (name.isEmpty() || name.length() > 80 || name.chars().anyMatch(Character::isISOControl)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Informe um nome de até 80 caracteres.");
        }
        if (!valid(input.latitude(), 85.051128) || !valid(input.longitude(), 180)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Confira a latitude e a longitude.");
        }
        Equipment model = MODELS.stream().filter(item -> item.id().equals(input.model()))
            .findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Modelo inválido."));
        return new Equipment(id, name, model.name(),
            model.description(), model.health(), model.flow(), model.pressure(), model.temp(),
            model.image(), model.trend(), HISTORY_NOTE, model.id(), input.latitude(), input.longitude(), false, List.of(), List.of());

    }

    private Equipment save(Equipment item) throws IOException {
        Path temporary = Files.createTempFile(directory, "bomba-", ".tmp");
        try {
            Files.write(temporary, json.writerWithDefaultPrettyPrinter().writeValueAsBytes(item));
            Files.move(temporary, directory.resolve(item.id() + ".json"),
                StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temporary);
        }
        return item;
    }

    private boolean valid(Double value, double limit) {
        return value != null && Double.isFinite(value) && Math.abs(value) <= limit;
    }

    @GetMapping("/{id}")
    public Equipment detail(@PathVariable String id) throws IOException {
        return list().stream()
            .filter(item -> item.id().equals(id))
            .findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                "Equipamento não encontrado."));
    }
}
